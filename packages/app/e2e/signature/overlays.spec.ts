// Numeric and keyboard checks for the Signature overlay recipes (U06, U06B) on e2e/fixtures/signature-overlays.html.
// Expected boxes come from the More board (menu=view, 1600 x 1000): the View options menu sits at
// x 292, y 518 and measures 248 x 252 with rows of 28 and separators of 1 plus 4 + 4 margin.
import { expect, test, type Page } from "@playwright/test"

const fixture = (demo: string) => `/e2e/fixtures/signature-overlays.html?demo=${demo}`

async function open(page: Page, demo: string) {
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await page.goto(fixture(demo))
  await expect(page.locator("html")).toHaveAttribute("data-shell", "signature")
}

const box = async (page: Page, selector: string) => {
  const b = await page.locator(selector).first().boundingBox()
  if (!b) throw new Error(`no box for ${selector}`)
  return b
}

/** Chrome stores alpha in 8 bits, so 0.045 reads back as 0.043: compare colours with a small tolerance. */
const nums = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number)
function expectColor(actual: string, expected: string) {
  const a = nums(actual)
  const e = nums(expected)
  const pad = (v: number[]) => (v.length === 3 ? [...v, 1] : v)
  const [pa, pe] = [pad(a), pad(e)]
  expect(pa.length).toBe(pe.length)
  pa.forEach((v, i) => expect(Math.abs(v - pe[i]!)).toBeLessThan(i === 3 ? 0.006 : 1.01))
}

const css = (page: Page, selector: string, props: string[]) =>
  page
    .locator(selector)
    .first()
    .evaluate((el, names) => {
      const s = getComputedStyle(el)
      return Object.fromEntries(names.map((n) => [n, s.getPropertyValue(n)]))
    }, props)

/** Shows a toast with the page's own function; `undo` gives it a button. */
const toast = (page: Page, input: { title: string; undo?: boolean; [option: string]: unknown }) =>
  page.evaluate(({ undo, ...input }) => {
    const show = (globalThis as unknown as { showVxsToast(options: Record<string, unknown>): number }).showVxsToast
    return show(undo ? { ...input, actions: [{ label: "Undo", onClick() {} }] } : input)
  }, input)

test.describe("signature overlays", () => {
  test("View options menu matches the More board box", async ({ page }) => {
    await open(page, "view")
    const menu = page.locator('[data-vxs="menu"][aria-label="View options"]')
    await expect(menu).toBeVisible()
    const b = await box(page, '[data-vxs="menu"][aria-label="View options"]')
    expect(b.x).toBeCloseTo(292, 0)
    expect(b.y).toBeCloseTo(518, 0)
    expect(b.width).toBeCloseTo(248, 0)
    expect(b.height).toBeCloseTo(252, 0)
    const s = await css(page, '[data-vxs="menu"][aria-label="View options"]', [
      "background-color",
      "border-top-left-radius",
      "border-top-width",
      "border-top-color",
      "padding-top",
      "color",
    ])
    expectColor(s["background-color"], "rgb(43, 38, 54)")
    expect(s["border-top-left-radius"]).toBe("10px")
    expect(s["border-top-width"]).toBe("1px")
    expectColor(s["border-top-color"], "rgba(255, 255, 255, 0.08)")
    expect(s["padding-top"]).toBe("4px")
    expectColor(s.color, "rgb(189, 187, 196)")
  })

  test("View options rows: 28 tall, board paddings and offsets", async ({ page }) => {
    await open(page, "view")
    const rows = page.locator('[data-vxs="menu"][aria-label="View options"] > [data-vxs="menu-item"]')
    await expect(rows).toHaveCount(8)
    // Board rows start at y 523 (menu top 518 + 1 border + 4 padding) and are 238 wide.
    const tops = [523, 551, 579, 607, 644, 672, 700, 737]
    for (let i = 0; i < 8; i++) {
      const b = (await rows.nth(i).boundingBox())!
      expect(b.height).toBeCloseTo(28, 0)
      expect(b.width).toBeCloseTo(238, 0)
      expect(b.x).toBeCloseTo(297, 0)
      expect(b.y).toBeCloseTo(tops[i]!, 0)
    }
    const pad = (i: number) => rows.nth(i).evaluate((el) => getComputedStyle(el).padding)
    expect(await pad(0)).toBe("0px 8px 0px 10px") // submenu row
    expect(await pad(4)).toBe("0px 8px 0px 10px") // checkbox row
    expect(await pad(5)).toBe("0px 10px") // no meta, no check
    const sep = page.locator('[data-vxs="menu"][aria-label="View options"] > [data-vxs="menu-separator"]').first()
    const sb = (await sep.boundingBox())!
    expect(sb.height).toBeCloseTo(1, 0)
    expect(sb.width).toBeCloseTo(226, 0)
    expect(sb.y).toBeCloseTo(639, 0)
    expectColor(await sep.evaluate((el) => getComputedStyle(el).backgroundColor), "rgba(255, 255, 255, 0.07)")
    const value = rows.nth(0).locator('[data-part="value"]')
    expect(await value.evaluate((el) => getComputedStyle(el).fontSize)).toBe("12px")
    expectColor(await value.evaluate((el) => getComputedStyle(el).color), "rgb(169, 167, 176)")
  })

  test("a submenu opens 4 px under the parent edge, 200 wide, with a radio check", async ({ page }) => {
    await open(page, "view")
    await page.locator('[data-vxs="menu-item"]', { hasText: "Group by" }).click()
    const sub = page.locator('[data-vxs="menu"][aria-label="Group by"]')
    await expect(sub).toBeVisible()
    const b = (await sub.boundingBox())!
    expect(b.x).toBeCloseTo(536, 0)
    expect(b.width).toBeCloseTo(200, 0)
    const checked = sub.locator('[data-vxs="menu-item"][aria-checked="true"]')
    await expect(checked).toHaveCount(1)
    await expect(checked.locator('[data-part="check"] svg')).toHaveCount(1)
    // An open submenu row takes the selected fill.
    const parent = page.locator('[data-vxs="menu-item"]', { hasText: "Group by" })
    expectColor(await parent.evaluate((el) => getComputedStyle(el).backgroundColor), "rgba(255, 255, 255, 0.085)")
  })

  test("hover is a 4.5% fill, keyboard-active is the selected fill", async ({ page }) => {
    await open(page, "more")
    const rows = page.locator('[data-vxs="menu"][aria-label="More"] > [data-vxs="menu-item"]')
    await rows.nth(1).hover()
    await expect(rows.nth(1)).toHaveAttribute("data-highlighted", "")
    expectColor(await rows.nth(1).evaluate((el) => getComputedStyle(el).backgroundColor), "rgba(255, 255, 255, 0.045)")
    expectColor(await rows.nth(1).evaluate((el) => getComputedStyle(el).color), "rgb(236, 235, 239)")
    await page.keyboard.press("ArrowDown")
    const active = page.locator('[data-vxs="menu-item"][data-highlighted]')
    await expect(active).toHaveCount(1)
    expectColor(await active.evaluate((el) => getComputedStyle(el).backgroundColor), "rgba(255, 255, 255, 0.085)")
  })

  test("More rows: selected route, meta, key chip, glyph slot", async ({ page }) => {
    await open(page, "more")
    const rows = page.locator('[data-vxs="menu"][aria-label="More"] > [data-vxs="menu-item"]')
    const first = rows.nth(0)
    await expect(first).toHaveAttribute("aria-current", "page")
    const s = await first.evaluate((el) => {
      const c = getComputedStyle(el)
      return { bg: c.backgroundColor, shadow: c.boxShadow, color: c.color }
    })
    expectColor(s.bg, "rgba(255, 255, 255, 0.085)")
    expect(s.shadow).toMatch(/rgba\(255, 255, 255, 0.02[2-5]\)/)
    const glyph = (await first.locator('[data-part="glyph"]').boundingBox())!
    expect([glyph.width, glyph.height]).toEqual([16, 16])
    const meta = rows.nth(1).locator('[data-part="meta"]')
    expect(await meta.evaluate((el) => getComputedStyle(el).fontSize)).toBe("11px")
    expectColor(await meta.evaluate((el) => getComputedStyle(el).color), "rgb(169, 167, 176)")
    const key = rows.nth(3).locator('[data-part="key"]')
    const kb = (await key.boundingBox())!
    expect(kb.height).toBeCloseTo(18, 0)
    const ks = await key.evaluate((el) => {
      const c = getComputedStyle(el)
      return { r: c.borderTopLeftRadius, b: c.borderTopColor, p: c.paddingLeft }
    })
    expect(ks).toEqual({ r: "4px", b: "rgba(255, 255, 255, 0.12)", p: "5px" })
  })

  test("dialog: scrim, panel, header, close button", async ({ page }) => {
    await open(page, "dialog")
    const dialog = page.locator('[data-vxs="dialog"]')
    await expect(dialog).toBeVisible()
    const scrim = page.locator('[data-vxs="scrim"]')
    expectColor(await scrim.evaluate((el) => getComputedStyle(el).backgroundColor), "rgba(0, 0, 0, 0.32)")
    const sb = (await scrim.boundingBox())!
    expect([sb.x, sb.y, sb.width, sb.height]).toEqual([0, 0, 1600, 1000])
    const b = (await dialog.boundingBox())!
    expect(b.width).toBeCloseTo(560, 0)
    expect(b.x + b.width / 2).toBeCloseTo(800, 0)
    expect(b.y + b.height / 2).toBeCloseTo(500, 0)
    const s = await css(page, '[data-vxs="dialog"]', [
      "background-color",
      "border-top-left-radius",
      "border-top-color",
      "max-height",
    ])
    expectColor(s["background-color"], "rgb(24, 20, 30)")
    expect(s["border-top-left-radius"]).toBe("12px")
    expectColor(s["border-top-color"], "rgba(255, 255, 255, 0.08)")
    const title = page.locator('[data-vxs="dialog-header"] [data-part="title"]')
    expect(await title.evaluate((el) => getComputedStyle(el).font.startsWith("600 15px / 20px"))).toBe(true)
    const desc = page.locator('[data-vxs="dialog-header"] [data-part="description"]')
    expect(await desc.evaluate((el) => getComputedStyle(el).fontSize)).toBe("12px")
    const close = (await page.locator('[data-vxs="dialog-close"]').boundingBox())!
    expect([close.width, close.height]).toEqual([24, 24])
    // Close sits 13 px in from the right edge (1 border + 16 padding - 4 margin) and 15 below the top.
    expect(b.x + b.width - (close.x + close.width)).toBeCloseTo(13, 0)
    expect(close.y - b.y).toBeCloseTo(1 + 16 - 2, 0)
    const foot = page.locator('[data-vxs="dialog-footer"]')
    expectColor(await foot.evaluate((el) => getComputedStyle(el).borderTopColor), "rgba(255, 255, 255, 0.07)")
    expect(await foot.evaluate((el) => getComputedStyle(el).padding)).toBe("12px 16px")
  })

  test("dialog closes on Escape", async ({ page }) => {
    await open(page, "dialog")
    await expect(page.locator('[data-vxs="dialog"]')).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(page.locator('[data-vxs="dialog"]')).toHaveCount(0)
  })

  test("route header: 44 tall, glyph at x 20, title at x 40, hairline on scroll, Close 24", async ({ page }) => {
    await open(page, "route")
    const header = page.locator('[data-vxs="route-header"]')
    const hb = (await header.boundingBox())!
    expect(hb.height).toBeCloseTo(44, 0)
    expect(hb.width).toBeCloseTo(1256, 0)
    expect((await page.locator('[data-vxs="route-header"] [data-part="glyph"]').boundingBox())!.x).toBeCloseTo(20, 0)
    const title = (await page.locator('[data-vxs="route-header"] [data-part="title"]').boundingBox())!
    expect(title.x).toBeCloseTo(40, 0)
    const sub = (await page.locator('[data-vxs="route-header"] [data-part="subtitle"]').boundingBox())!
    expect(sub.x - (title.x + title.width)).toBeCloseTo(8, 0)
    const close = (await page.locator('[data-vxs="route-close"]').boundingBox())!
    expect([close.width, close.height]).toEqual([24, 24])
    expect(1256 - (close.x + close.width)).toBeCloseTo(12, 0)
    const control = (await page.locator('[data-testid="route-control"]').boundingBox())!
    expect(close.x - (control.x + control.width)).toBeCloseTo(6, 0)
    expectColor(await header.evaluate((el) => getComputedStyle(el).borderBottomColor), "rgba(0, 0, 0, 0)")
    await page.locator('[data-testid="route-scroller"]').evaluate((el) => (el.scrollTop = 40))
    await expect(header).toHaveAttribute("data-scrolled", "")
    await expect
      .poll(() => header.evaluate((el) => getComputedStyle(el).borderBottomColor))
      .toBe("rgba(255, 255, 255, 0.07)")
  })

  test("toast: card and pill", async ({ page }) => {
    await open(page, "toast")
    const toasts = page.locator('[data-vxs="toast"]')
    await expect(toasts).toHaveCount(1)
    const card = page.locator('[data-vxs="toast"][data-variant="card"]')
    const s = await css(page, '[data-vxs="toast"][data-variant="card"]', [
      "background-color",
      "border-top-left-radius",
      "padding-left",
      "width",
    ])
    expectColor(s["background-color"], "rgb(43, 38, 54)")
    expect(s["border-top-left-radius"]).toBe("10px")
    expect(s["width"]).toBe("400px")
    expect(await card.evaluate((el) => getComputedStyle(el.closest("[data-vxs=toast-region]")!).zIndex)).toBe("60")
    await page.goto(`${fixture("toast")}&pill`)
    const pill = (await page.locator('[data-vxs="toast"][data-variant="pill"]').boundingBox())!
    expect(pill.height).toBeCloseTo(24, 0)
    expect(
      await page
        .locator('[data-vxs="toast"][data-variant="pill"]')
        .evaluate((el) => getComputedStyle(el).borderTopColor),
    ).toBe("rgba(182, 159, 247, 0.34)")
  })

  test("toast: good news has the green check, and buttons, long words and a narrow window fit", async ({ page }) => {
    const card = page.locator('[data-vxs="toast"][data-variant="card"]')
    const words = "Two files changed on both sides. Keep one version of each file, then try to merge the branch again."
    for (const width of [900, 360]) {
      await page.setViewportSize({ width, height: 400 })
      await page.goto(`${fixture("toast")}&none`)
      await toast(page, { title: "Provider connected", description: words, undo: true, done: true, duration: 600_000 })
      await expect(card).toHaveCSS("width", width === 900 ? "400px" : "328px")
      await expect(card).toHaveCSS("opacity", "1")
      expectColor(
        await card.locator('[data-part="icon"]').evaluate((el) => getComputedStyle(el).color),
        "rgb(98, 196, 141)",
      )
      const box = (await card.boundingBox())!
      const title = (await card.locator('[data-part="title"]').boundingBox())!
      const text = (await card.locator('[data-part="description"]').boundingBox())!
      const undo = (await card.getByRole("button", { name: "Undo" }).boundingBox())!
      // The words in lines of 16, the button under them and in line with them, all of it inside the card.
      expect(text.height).toBeGreaterThanOrEqual(32)
      expect(undo.x).toBeCloseTo(title.x, 0)
      expect(undo.y).toBeGreaterThanOrEqual(text.y + text.height)
      expect(undo.y + undo.height).toBeLessThan(box.y + box.height)
      expect(await card.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false)
      await card.getByRole("button", { name: "Dismiss" }).click()
      await expect(card).toHaveCount(0)
    }
  })

  test("toast: the boards' line, 32 tall with its check", async ({ page }) => {
    await page.goto(`${fixture("toast")}&none`)
    await toast(page, { title: "Link copied", variant: "line", duration: 600_000 })
    const line = page.locator('[data-vxs="toast"][data-variant="line"]')
    await expect(line.locator('[data-part="icon"] svg')).toBeVisible()
    await expect(line).toHaveCSS("height", "32px")
    await expect(line).toHaveCSS("border-radius", "8px")
    await expect(line.locator('[data-part="title"]')).toHaveCSS("font-size", "12px")
    await expect(line.getByRole("button")).toHaveCount(0)
  })

  test("toasts come one at a time; one that stays returns, and equal words are one toast", async ({ page }) => {
    await page.goto(`${fixture("toast")}&none`)
    const seen = page.locator('[data-vxs="toast"]:visible')
    await toast(page, { title: "Permission required", persistent: true })
    await expect(seen).toHaveText("Permission required")
    // A card waits for the one before it; a done line makes way at once.
    const first = await toast(page, { title: "First refusal", description: "Why", duration: 1_500 })
    expect(await toast(page, { title: "First refusal", description: "Why", duration: 1_500 })).toBe(first)
    await toast(page, { title: "Link copied", variant: "line", duration: 600_000 })
    await expect(seen).toHaveCount(1)
    await expect(seen).toContainText("First refusal")
    await expect(seen).toHaveText("Link copied")
    await toast(page, { title: "Second refusal", description: "Why", duration: 1_000 })
    await expect(seen).toContainText("Second refusal")
    await expect(seen).toHaveText("Permission required")
    // Not from under the pointer.
    await seen.hover()
    await toast(page, { title: "Third refusal", description: "Why", duration: 1_000 })
    await page.waitForTimeout(400)
    await expect(seen).toHaveText("Permission required")
    await page.mouse.move(5, 5)
    await expect(seen).toContainText("Third refusal")
    await expect(seen).toHaveText("Permission required")
    await seen.getByRole("button", { name: "Dismiss" }).click()
    await expect(page.locator('[data-vxs="toast"]')).toHaveCount(0)
    // Closed under the pointer, it does not hold the next one's time.
    await toast(page, { title: "Goes by itself", description: "Why", duration: 600 })
    await expect(seen).toContainText("Goes by itself")
    await page.mouse.move(5, 5)
    await expect(seen).toHaveCount(0)
  })

  test("a toast that stays is read out once, not again each time it returns", async ({ page }) => {
    await page.goto(`${fixture("toast")}&none`)
    const seen = page.locator('[data-vxs="toast"]:visible')
    await toast(page, { title: "First refusal", description: "Why", duration: 700 })
    // It comes behind another: what is read out is the first time it shows.
    await toast(page, { title: "Permission required", persistent: true })
    await expect(seen).toHaveText("Permission required")
    await expect(seen).toHaveAttribute("aria-live", "assertive")
    await toast(page, { title: "Second refusal", description: "Why", duration: 700 })
    await expect(seen).toContainText("Second refusal")
    await expect(seen).toHaveAttribute("aria-live", "assertive")
    await expect(seen).toHaveText("Permission required")
    // A live region that comes back is a new one to the browser, which reads it out.
    await expect(seen).toHaveAttribute("aria-live", "off")
  })

  test("one that goes by itself does not hold back one that stays for longer than ten seconds", async ({ page }) => {
    await page.clock.install()
    await page.goto(`${fixture("toast")}&none`)
    const seen = page.locator('[data-vxs="toast"]:visible')
    await toast(page, { title: "A question waits", persistent: true, undo: true })
    // A tool says how long its words stand.
    await toast(page, { title: "Said by a tool", description: "Why", duration: 600_000 })
    await expect(seen).toContainText("Said by a tool")
    await page.clock.runFor(8_000)
    await expect(seen).toContainText("Said by a tool")
    await page.clock.runFor(3_000)
    await expect(seen).toContainText("A question waits")
    await expect(page.locator('[data-vxs="toast"]')).toHaveCount(1)
  })

  test("Tab keeps a toast that stays, and a done line that waited is seen for its time", async ({ page }) => {
    await page.goto(`${fixture("toast")}&none`)
    const seen = page.locator('[data-vxs="toast"]:visible')
    await toast(page, { title: "Permission required", persistent: true, undo: true })
    await page.getByRole("button", { name: "Undo" }).focus()
    await toast(page, { title: "Refusal", description: "Why", duration: 5_000 })
    await page.keyboard.press("Tab")
    await expect(seen.getByRole("button", { name: "Dismiss" })).toBeFocused()
    await page.waitForTimeout(300)
    await expect(seen).toContainText("Permission required")
    await page.keyboard.press("Enter")
    await expect(seen).toContainText("Refusal")
    await toast(page, { title: "Link copied", variant: "line", duration: 4_000 })
    await toast(page, { title: "Another refusal", description: "Why", duration: 900 })
    await expect(seen).toHaveText("Link copied")
    await page.waitForTimeout(600)
    await expect(seen).toHaveText("Link copied")
    await expect(seen).toContainText("Another refusal")
    await expect(seen).toHaveCount(0)
  })

  test("a toast with a button stays ten seconds, longer under the pointer or the focus", async ({ page }) => {
    await page.clock.install()
    await page.goto(`${fixture("toast")}&none`)
    const undo = page.getByRole("button", { name: "Undo" })
    const status = page.getByRole("status").filter({ hasText: "Archived" })
    const show = () => toast(page, { title: "Archived", duration: 2_000, undo: true })
    await show()
    await expect(undo).toBeVisible()
    await page.clock.runFor(9_000)
    await expect(status).toHaveCount(1)
    await undo.focus()
    await page.clock.runFor(30_000)
    await expect(status).toHaveCount(1)
    await undo.blur()
    await status.hover()
    await page.clock.runFor(30_000)
    await expect(status).toHaveCount(1)
    await page.mouse.move(5, 5)
    await page.clock.runFor(2_000)
    await expect(status).toHaveCount(0)
  })

  test("cards and empty states", async ({ page }) => {
    await open(page, "cards")
    const radius = (id: string) =>
      css(page, `[data-testid="${id}"]`, [
        "border-top-left-radius",
        "border-top-color",
        "background-color",
        "box-shadow",
      ])
    const outline = await radius("card-outline")
    expect(outline["border-top-left-radius"]).toBe("10px")
    expectColor(outline["border-top-color"], "rgba(255, 255, 255, 0.07)")
    expectColor(outline["background-color"], "rgba(0, 0, 0, 0)")
    expect(outline["box-shadow"]).toBe("none")
    const dock = await radius("card-dock")
    expect(dock["border-top-left-radius"]).toBe("12px")
    expectColor(dock["border-top-color"], "rgba(255, 255, 255, 0.12)")
    const raised = await radius("card-raised")
    expectColor(raised["background-color"], "rgb(39, 34, 49)")
    expectColor(raised["border-top-color"], "rgba(255, 255, 255, 0.08)")
    expect(raised["box-shadow"]).toMatch(/rgba\(255, 255, 255, 0.04[3-5]\)/)
    const line = await box(page, '[data-testid="empty-line"] [data-vxs="empty"]')
    expect(line.height).toBeCloseTo(48, 0)
    const center = await css(page, '[data-testid="empty-center"] [data-part="title"]', ["font-size", "color"])
    expect(center["font-size"]).toBe("13px")
    expectColor(center.color, "rgb(236, 235, 239)")
    const dashed = await css(page, '[data-testid="empty-dashed"] [data-vxs="empty"]', [
      "border-top-style",
      "border-top-left-radius",
      "padding-left",
    ])
    expect(dashed).toEqual({ "border-top-style": "dashed", "border-top-left-radius": "8px", "padding-left": "12px" })
  })

  test("popover uses the menu surface", async ({ page }) => {
    await open(page, "popover")
    const s = await css(page, '[data-vxs="popover"]', [
      "background-color",
      "border-top-left-radius",
      "z-index",
      "padding-left",
    ])
    expectColor(s["background-color"], "rgb(43, 38, 54)")
    expect(s["border-top-left-radius"]).toBe("10px")
    expect(s["padding-left"]).toBe("4px")
    const b = await box(page, '[data-vxs="popover"]')
    expect(b.width).toBeCloseTo(280, 0)
  })
})

// ?demo=keys: a menu and a popover that start closed and open in the recipes' own portal, as they do in the app.
test.describe("signature overlays by keyboard", () => {
  const inside = (page: Page, selector: string) =>
    page.locator(selector).evaluate((el) => el.contains(document.activeElement))

  // Kobalte gives a newly opened menu's first row the focus on a zero timer. A submenu opened by key has that row
  // focused before the timer fires, so a key sent in between is undone by it: one trip through the page's timer
  // queue puts the test behind it.
  const timers = (page: Page) => page.evaluate(() => new Promise<void>((done) => setTimeout(done, 0)))

  test("a menu takes focus however it is opened, and Escape hands it back", async ({ page }) => {
    await open(page, "keys")
    const trigger = page.getByTestId("keys-menu")
    const menu = page.getByRole("menu", { name: "Mode", exact: true })
    for (const key of ["Enter", "Space", "ArrowDown"]) {
      await trigger.focus()
      await page.keyboard.press(key)
      await expect(menu).toBeVisible()
      await expect(menu.getByRole("menuitemradio", { name: "Manual" })).toBeFocused()
      await page.keyboard.press("Escape")
      await expect(menu).toHaveCount(0)
      await expect(trigger).toBeFocused()
    }
    await trigger.click()
    await expect(menu).toBeVisible()
    await expect.poll(() => inside(page, '[data-vxs="menu"]')).toBe(true)
    await page.keyboard.press("Escape")
    await expect(menu).toHaveCount(0)
    await expect(trigger).toBeFocused()
  })

  test("the arrow keys, Home and End move, and Tab stays in the open menu", async ({ page }) => {
    await open(page, "keys")
    await page.getByTestId("keys-menu").focus()
    await page.keyboard.press("Enter")
    const menu = page.getByRole("menu", { name: "Mode", exact: true })
    await expect(menu.getByRole("menuitemradio", { name: "Manual" })).toBeFocused()
    await page.keyboard.press("ArrowDown")
    await expect(menu.getByRole("menuitemradio", { name: "Plan" })).toBeFocused()
    // The keyboard-active row takes the selected fill.
    expectColor(
      await menu.getByRole("menuitemradio", { name: "Plan" }).evaluate((el) => getComputedStyle(el).backgroundColor),
      "rgba(255, 255, 255, 0.085)",
    )
    await page.keyboard.press("ArrowUp")
    await expect(menu.getByRole("menuitemradio", { name: "Manual" })).toBeFocused()
    await page.keyboard.press("End")
    await expect(menu.getByRole("menuitem", { name: "Host settings…" })).toBeFocused()
    await page.keyboard.press("Home")
    await expect(menu.getByRole("menuitemradio", { name: "Manual" })).toBeFocused()
    await page.keyboard.press("Tab")
    await expect(menu).toBeVisible()
    expect(await inside(page, '[data-vxs="menu"]')).toBe(true)
  })

  test("a pick closes the menu and hands focus back to the trigger", async ({ page }) => {
    await open(page, "keys")
    const trigger = page.getByTestId("keys-menu")
    await trigger.focus()
    await page.keyboard.press("Enter")
    const menu = page.getByRole("menu", { name: "Mode", exact: true })
    await expect(menu.getByRole("menuitemradio", { name: "Manual" })).toBeFocused()
    await page.keyboard.press("ArrowDown")
    await expect(menu.getByRole("menuitemradio", { name: "Plan" })).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(menu).toHaveCount(0)
    await expect(trigger).toBeFocused()
    await expect(trigger).toHaveText("Mode: Plan")
    // A pick with the pointer closes it too.
    await trigger.click()
    await menu.getByRole("menuitemradio", { name: "Full access" }).click()
    await expect(menu).toHaveCount(0)
    await expect(trigger).toBeFocused()
    await expect(trigger).toHaveText("Mode: Full access")
  })

  test("a row reached by a key pressed while the menu opens keeps its fill", async ({ page }) => {
    await open(page, "keys")
    await page.getByTestId("keys-menu").focus()
    // The second press goes out before the page has answered the first.
    await Promise.all([page.keyboard.press("Enter"), page.keyboard.press("ArrowDown")])
    const row = page.getByRole("menu", { name: "Mode", exact: true }).getByRole("menuitemradio", { name: "Plan" })
    await expect(row).toBeFocused()
    // The menu's own first focus has come and gone by then.
    await timers(page)
    await expect(row).toBeFocused()
    expectColor(await row.evaluate((el) => getComputedStyle(el).backgroundColor), "rgba(255, 255, 255, 0.085)")
  })

  test("ArrowRight opens a submenu, ArrowLeft closes it, and a pick closes only the submenu", async ({ page }) => {
    await open(page, "keys")
    const trigger = page.getByTestId("keys-menu")
    await trigger.focus()
    await page.keyboard.press("Enter")
    const menu = page.getByRole("menu", { name: "Mode", exact: true })
    const row = menu.getByRole("menuitem", { name: "Density" })
    const sub = page.getByRole("menu", { name: "Density", exact: true })
    await expect(menu.getByRole("menuitemradio", { name: "Manual" })).toBeFocused()
    // The menu's own first focus comes in a timer, and would shut a submenu opened before it.
    await timers(page)
    for (const _ of [1, 2, 3]) await page.keyboard.press("ArrowDown")
    await expect(row).toBeFocused()
    await page.keyboard.press("ArrowRight")
    await expect(sub).toBeVisible()
    await expect(sub.getByRole("menuitemradio", { name: "Compact" })).toBeFocused()
    await timers(page)
    await page.keyboard.press("ArrowLeft")
    await expect(sub).toHaveCount(0)
    await expect(row).toBeFocused()
    await page.keyboard.press("ArrowRight")
    await expect(sub.getByRole("menuitemradio", { name: "Compact" })).toBeFocused()
    await timers(page)
    await page.keyboard.press("End")
    await expect(sub.getByRole("menuitemradio", { name: "Comfortable" })).toBeFocused()
    await page.keyboard.press("Enter")
    // The More board keeps the parent open after a pick in a submenu: the row shows the new value and has the focus.
    await expect(sub).toHaveCount(0)
    await expect(menu).toBeVisible()
    await expect(row).toBeFocused()
    await expect(row.locator('[data-part="value"]')).toHaveText("Comfortable")
    await page.keyboard.press("Escape")
    await expect(menu).toHaveCount(0)
    await expect(trigger).toBeFocused()
  })

  test("Escape in a submenu closes only the submenu, a second Escape the menu", async ({ page }) => {
    await open(page, "keys")
    const trigger = page.getByTestId("keys-menu")
    const menu = page.getByRole("menu", { name: "Mode", exact: true })
    const row = menu.getByRole("menuitem", { name: "Density" })
    const sub = page.getByRole("menu", { name: "Density", exact: true })
    await trigger.focus()
    await page.keyboard.press("Enter")
    await expect(menu.getByRole("menuitemradio", { name: "Manual" })).toBeFocused()
    for (const _ of [1, 2, 3]) await page.keyboard.press("ArrowDown")
    await page.keyboard.press("ArrowRight")
    await expect(sub.getByRole("menuitemradio", { name: "Compact" })).toBeFocused()
    await timers(page)
    // The More board closes the submenu first (More.dc.html, the Escape handler).
    await page.keyboard.press("Escape")
    await expect(sub).toHaveCount(0)
    await expect(menu).toBeVisible()
    await expect(row).toBeFocused()
    await page.keyboard.press("Escape")
    await expect(menu).toHaveCount(0)
    await expect(trigger).toBeFocused()
    // Opened by hover the focus is still on the submenu's row: the same two steps.
    await trigger.click()
    await row.hover()
    await expect(sub).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(sub).toHaveCount(0)
    await expect(menu).toBeVisible()
    await expect(row).toBeFocused()
    await page.keyboard.press("Escape")
    await expect(menu).toHaveCount(0)
    await expect(trigger).toBeFocused()
  })

  test("a row reached by key takes the selected fill, a hovered row the hover fill", async ({ page }) => {
    await open(page, "keys")
    const trigger = page.getByTestId("keys-menu")
    const menu = page.getByRole("menu", { name: "Mode", exact: true })
    const sub = page.getByRole("menu", { name: "Density", exact: true })
    const fill = (name: string, within = menu) =>
      within
        .getByRole(/Density|Host/.test(name) ? "menuitem" : "menuitemradio", { name })
        .evaluate((el) => getComputedStyle(el).backgroundColor)
    // The first row of a menu opened by key, on every open.
    for (const key of ["Enter", "Space"]) {
      await trigger.focus()
      await page.keyboard.press(key)
      await expect(menu.getByRole("menuitemradio", { name: "Manual" })).toBeFocused()
      await expect(menu).toHaveAttribute("data-nav", "key")
      expectColor(await fill("Manual"), "rgba(255, 255, 255, 0.085)")
      await page.keyboard.press("Escape")
      await expect(menu).toHaveCount(0)
    }
    await trigger.focus()
    await page.keyboard.press("Enter")
    await expect(menu.getByRole("menuitemradio", { name: "Manual" })).toBeFocused()
    await menu.getByRole("menuitemradio", { name: "Plan" }).hover()
    await expect(menu).toHaveAttribute("data-nav", "pointer")
    expectColor(await fill("Plan"), "rgba(255, 255, 255, 0.045)")
    // The first row of a submenu opened by key.
    await page.keyboard.press("ArrowDown")
    await page.keyboard.press("ArrowDown")
    await expect(menu.getByRole("menuitem", { name: "Density" })).toBeFocused()
    await page.keyboard.press("ArrowRight")
    await expect(sub.getByRole("menuitemradio", { name: "Compact" })).toBeFocused()
    await expect(sub).toHaveAttribute("data-nav", "key")
    expectColor(await fill("Compact", sub), "rgba(255, 255, 255, 0.085)")
    await timers(page)
    await page.keyboard.press("Escape")
    await page.keyboard.press("Escape")
    await expect(menu).toHaveCount(0)
    // Opened with the pointer nothing is highlighted until the pointer is on a row.
    await trigger.click()
    await expect(menu).toHaveAttribute("data-nav", "pointer")
    await expect(menu.locator("[data-highlighted]")).toHaveCount(0)
  })

  test("a pick with the pointer in a submenu leaves its row focused with no fill", async ({ page }) => {
    await open(page, "keys")
    const menu = page.getByRole("menu", { name: "Mode", exact: true })
    const row = menu.getByRole("menuitem", { name: "Density" })
    const sub = page.getByRole("menu", { name: "Density", exact: true })
    await page.getByTestId("keys-menu").click()
    await row.hover()
    await sub.getByRole("menuitemradio", { name: "Compact" }).click()
    await expect(sub).toHaveCount(0)
    await expect(menu).toBeVisible()
    await expect(row.locator('[data-part="value"]')).toHaveText("Compact")
    // The pointer is where the submenu was, not on the row: the More board shows no fill there.
    await expect(row).toBeFocused()
    await expect(menu).toHaveAttribute("data-nav", "rest")
    await expect.poll(() => row.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgba(0, 0, 0, 0)")
    // The keys go on from that row.
    await page.keyboard.press("ArrowDown")
    await expect(menu.getByRole("menuitem", { name: "Host settings…" })).toBeFocused()
    expectColor(
      await menu
        .getByRole("menuitem", { name: "Host settings…" })
        .evaluate((el) => getComputedStyle(el).backgroundColor),
      "rgba(255, 255, 255, 0.085)",
    )
  })

  test("a heading is a 24 px block, and the menu is named by its label", async ({ page }) => {
    await open(page, "keys")
    await page.getByTestId("keys-menu").click()
    const menu = page.locator('[data-vxs="menu"]')
    await expect(menu).toBeVisible()
    const heading = await box(page, '[data-vxs="menu-heading"]')
    expect(heading.height).toBe(24)
    expect(heading.width).toBe(238)
    const s = await css(page, '[data-vxs="menu-heading"]', [
      "padding",
      "font-size",
      "line-height",
      "font-weight",
      "color",
    ])
    expect(s.padding).toBe("6px 10px 4px")
    expect([s["font-size"], s["line-height"], s["font-weight"]]).toEqual(["11px", "14px", "500"])
    expectColor(s.color, "rgb(149, 146, 156)")
    // The first row starts right under the heading: border 1, padding 4, heading 24.
    const first = await box(page, '[data-vxs="menu-item"]')
    const top = (await box(page, '[data-vxs="menu"]')).y
    expect(first.y - top).toBe(29)
    // 2 border + 8 padding + 24 heading + 3 rows + a 9 px separator + 2 rows.
    expect(await menu.evaluate((el) => (el as HTMLElement).offsetHeight)).toBe(2 + 8 + 24 + 3 * 28 + 9 + 2 * 28)
    await expect(menu).toHaveAttribute("aria-label", "Mode")
    await expect(page.getByRole("menu", { name: "Mode", exact: true })).toHaveCount(1)
    await expect(page.getByRole("menu", { name: /Manual/ })).toHaveCount(0)
  })

  test("check marks: the More board's by default, the Chat board's as `fine`", async ({ page }) => {
    await open(page, "keys")
    const trigger = page.getByTestId("keys-menu")
    const mark = () =>
      page.locator('[data-vxs="menu-item"][aria-checked="true"] [data-part="check"] svg').evaluate((el) => ({
        d: el.querySelector("path")!.getAttribute("d"),
        stroke: el.getAttribute("stroke-width"),
        size: [el.getBoundingClientRect().width, el.getBoundingClientRect().height],
      }))
    await trigger.click()
    expect(await mark()).toEqual({ d: "M5.5 12.5l4.2 4.2 8.8-9.4", stroke: "2", size: [14, 14] })
    await page.getByRole("menuitemradio", { name: "Full access" }).click()
    await expect(page.locator('[data-vxs="menu"]')).toHaveCount(0)
    await trigger.click()
    expect(await mark()).toEqual({ d: "M5.5 12.5l4 4 9-9", stroke: "1.75", size: [14, 14] })
  })

  test("a popover takes focus on open and hands it back on Escape or Close", async ({ page }) => {
    await open(page, "keys")
    const trigger = page.getByTestId("keys-popover")
    const popover = page.getByRole("dialog", { name: "Model effort" })
    await trigger.focus()
    await page.keyboard.press("Enter")
    await expect(popover).toBeVisible()
    await expect(popover.getByRole("button", { name: "Light" })).toBeFocused()
    await page.keyboard.press("Escape")
    await expect(popover).toHaveCount(0)
    await expect(trigger).toBeFocused()
    await trigger.click()
    await expect(popover).toBeVisible()
    await expect.poll(() => inside(page, '[data-vxs="popover"]')).toBe(true)
    await popover.getByRole("button", { name: "Close" }).click()
    await expect(popover).toHaveCount(0)
    await expect(trigger).toBeFocused()
  })

  test("a popover opened with the pointer takes the focus itself, and Tab stays inside", async ({ page }) => {
    await open(page, "keys")
    const trigger = page.getByTestId("keys-popover")
    const popover = page.getByRole("dialog", { name: "Model effort" })
    const light = popover.getByRole("button", { name: "Light" })
    const close = popover.getByRole("button", { name: "Close" })
    // No control inside draws a ring until a key is used.
    await trigger.click()
    await expect(popover).toBeFocused()
    await page.keyboard.press("Tab")
    await expect(light).toBeFocused()
    await page.keyboard.press("Tab")
    await expect(close).toBeFocused()
    await page.keyboard.press("Tab")
    await expect(light).toBeFocused()
    await page.keyboard.press("Shift+Tab")
    await expect(close).toBeFocused()
    await expect(popover).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(popover).toHaveCount(0)
    await expect(trigger).toBeFocused()
    // Opened by key after that, the first control has the focus again.
    await page.keyboard.press("Space")
    await expect(light).toBeFocused()
    await page.keyboard.press("Shift+Tab")
    await expect(close).toBeFocused()
    await page.keyboard.press("Escape")
    // A text field takes the focus however the popover is opened.
    await page.getByTestId("keys-search").click()
    await expect(page.getByRole("dialog", { name: "Switch branch" }).getByRole("searchbox")).toBeFocused()
    await page.keyboard.press("Tab")
    await expect(page.getByRole("dialog", { name: "Switch branch" }).getByRole("searchbox")).toBeFocused()
  })
})

test("a question is an alert dialog: the safe answer has the focus, Escape is it, and the focus goes back", async ({
  page,
}) => {
  await page.goto(fixture("question"))
  await page.getByTestId("ask").click()
  const dialog = page.getByRole("alertdialog", { name: "Save workflow limits?" })
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveAccessibleDescription("One agent is working.")
  // The safe answer, although another button comes first.
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused()
  await expect(dialog.getByRole("button")).toHaveCount(2)
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
  await expect(page.getByTestId("answer")).toHaveText("safe")
  await expect(page.getByTestId("ask")).toBeFocused()
})

test("a persistent toast stays until it is closed", async ({ page }) => {
  await page.goto(`${fixture("toast")}&persistent`)
  const toast = (title: string) => page.getByRole("status").filter({ hasText: title })
  await expect(toast("Stays")).toHaveCount(1)
  await page.waitForTimeout(1_000)
  await expect(toast("Goes")).toHaveCount(0)
  await toast("Stays").getByRole("button", { name: "Close it" }).click()
  await expect(toast("Stays")).toHaveCount(0)
})

for (const on of [true, false])
  test(`flag ${on ? "on" : "off"}: a toast of today's ${on ? "has the × in place of" : "keeps"} its dismiss action`, async ({
    page,
  }) => {
    await page.addInitScript((value) => localStorage.setItem("vector.signature.v1", value), on ? "1" : "0")
    await page.goto(`${fixture("toast")}&today`)
    const buttons = page.getByRole("status").filter({ hasText: "Update failed" }).getByRole("button")
    await expect(buttons).toHaveCount(on ? 2 : 3)
    await expect(buttons.filter({ hasText: "Not now" })).toHaveCount(on ? 0 : 1)
    await buttons.and(page.getByRole("button", { name: "Dismiss" })).click()
    await expect(buttons).toHaveCount(0)
  })

for (const row of ["At once", "After a check"])
  test(`a question asked from a menu with Enter waits for its answer and keeps the focus (${row})`, async ({
    page,
  }) => {
    await page.goto(fixture("question"))
    const trigger = page.getByTestId("ask-menu")
    await trigger.focus()
    await page.keyboard.press("Enter")
    const item = page.getByRole("menuitem", { name: row })
    await expect(item).toBeVisible()
    await item.focus()
    await page.keyboard.press("Enter")
    const cancel = page.getByRole("alertdialog").getByRole("button", { name: "Cancel" })
    await expect(cancel).toBeFocused()
    // The menu has left by now and handed the focus to its trigger, which is behind the question.
    await expect(page.getByRole("menu")).toHaveCount(0)
    await page.waitForTimeout(300)
    await expect(cancel).toBeFocused()
    await page.evaluate(() => document.querySelector<HTMLElement>("[data-testid=ask]")!.focus())
    await expect(cancel).toBeFocused()
    await expect(page.getByTestId("answer")).toHaveText("none")
    await page.keyboard.press("Escape")
    await expect(trigger).toBeFocused()
  })

for (const fade of ["no-preference", "reduce"] as const)
  for (const [name, role, field] of [
    ["Open, then close", "dialog", "Second name"],
    ["Close, then open", "dialog", "Second name"],
    ["Ask, then close", "alertdialog", "Cancel"],
    ["Close, then ask", "alertdialog", "Cancel"],
  ] as const)
    for (const by of ["key", "mouse"])
      test(`a dialog that opens the next one and closes hands it the focus (${name}, ${by}, motion ${fade})`, async ({
        page,
      }) => {
        await page.emulateMedia({ reducedMotion: fade })
        await page.goto(fixture("handover"))
        await page.getByTestId("start").click()
        const button = page.getByRole("dialog", { name: "First" }).getByRole("button", { name })
        if (by === "key") await button.press("Enter")
        if (by === "mouse") await button.click()
        const second = page.getByRole(role, { name: "Second" })
        const at = second.getByRole(role === "dialog" ? "textbox" : "button", { name: field })
        await expect(at).toBeFocused()
        await expect(page.locator('[data-vxs="dialog"]')).toHaveCount(1)
        await page.waitForTimeout(300)
        await expect(at).toBeFocused()
        await page.keyboard.press("Escape")
        await expect(page.locator('[data-vxs="dialog"]')).toHaveCount(0)
        await expect(page.getByTestId("start")).toBeFocused()
      })

test("a dialog's field with an input method open: its Escape and Enter are the input method's", async ({ page }) => {
  await page.goto(fixture("handover"))
  await page.getByTestId("start").click()
  const dialog = page.getByRole("dialog", { name: "First" })
  const field = dialog.getByRole("textbox", { name: "Name" })
  await field.click()
  const input = await page.context().newCDPSession(page)
  const compose = (text: string) =>
    input.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length })
  await compose("にほ")
  await expect(field).toHaveValue("にほ")
  // Escape takes back what is being written and is not the dialog's.
  await page.keyboard.press("Escape")
  await page.waitForTimeout(200)
  await expect(dialog).toHaveCount(1)
  await compose("にほん")
  // The Enter that takes a word: the browser says 229 for it and types nothing.
  await field.evaluate((el) =>
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, isComposing: true, bubbles: true })),
  )
  await input.send("Input.insertText", { text: "日本" })
  await expect(dialog).toHaveCount(1)
  await expect(page.getByTestId("saved")).toHaveText("")
  await page.keyboard.press("Enter")
  await expect(dialog).toHaveCount(0)
  await expect(page.getByTestId("saved")).toHaveText("日本")
  await expect(page.getByTestId("start")).toBeFocused()
  // Saved by mouse in the middle of a word: the word is in what is saved, once.
  await page.getByTestId("start").click()
  await field.click()
  await compose("とう")
  await dialog.getByRole("button", { name: "Save" }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByTestId("saved")).toHaveText("日本|とう")
  await expect(page.getByTestId("start")).toBeFocused()
})

test("a popover's field with an input method open keeps its Escape; the next one closes the popover", async ({
  page,
}) => {
  await page.goto(fixture("keys"))
  await page.getByTestId("keys-search").click()
  const field = page.getByRole("searchbox", { name: "Search branches" })
  await expect(field).toBeFocused()
  const input = await page.context().newCDPSession(page)
  await input.send("Input.imeSetComposition", { text: "にほ", selectionStart: 2, selectionEnd: 2 })
  await expect(field).toHaveValue("にほ")
  await page.keyboard.press("Escape")
  await page.waitForTimeout(200)
  await expect(field).toBeFocused()
  await input.send("Input.insertText", { text: "日本" })
  await page.keyboard.press("Escape")
  await expect(field).toHaveCount(0)
  await expect(page.getByTestId("keys-search")).toBeFocused()
})

for (const { name, demo, opener, by, role } of [
  { name: "a popover opened by key", demo: "keys", opener: "keys-popover", by: "Enter", role: "dialog" },
  { name: "a popover opened by click", demo: "keys", opener: "keys-popover", by: "click", role: "dialog" },
  { name: "a dialog", demo: "dialog", opener: undefined, by: undefined, role: "dialog" },
  { name: "a question", demo: "question", opener: "ask", by: "Enter", role: "alertdialog" },
] as const)
  test(`${name} leaves the focus on the button a person has reached while it opens`, async ({ page }) => {
    // The person is there after the surface has asked for its first focus and before the timer that gives it.
    await page.addInitScript(() => {
      const reach = (event: Event) => {
        const surface = event.target
        if (!(surface instanceof HTMLElement)) return
        queueMicrotask(() => {
          const buttons = [...surface.querySelectorAll<HTMLElement>("button")]
          const button = buttons.find((item) => item.textContent === "Save") ?? buttons.at(-1)
          button?.setAttribute("data-reached", "")
          button?.focus()
        })
      }
      document.addEventListener("focusScope.autoFocusOnMount", reach, { capture: true, once: true })
    })
    await page.goto(fixture(demo))
    if (opener && by === "Enter") await page.getByTestId(opener).press("Enter")
    if (opener && by === "click") await page.getByTestId(opener).click()
    const reached = page.getByRole(role).locator("[data-reached]")
    await expect(reached).toBeVisible()
    // The surface's own first focus has come and gone by then.
    for (const _ of [1, 2, 3])
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done))))
    await expect(reached).toBeFocused()
  })
