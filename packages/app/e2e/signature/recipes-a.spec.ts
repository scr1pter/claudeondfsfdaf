// Numeric checks for the Signature recipes A fixture (U05): sizes, radii, colours, focus rings (BLEND 2.5, SIG 5.11).
// Flag on is set by the fixture itself. Run: bunx playwright test e2e/signature/recipes-a.spec.ts (CI only).
import { expect, test, type Locator, type Page } from "@playwright/test"

const fixture = "/e2e/fixtures/signature-recipes.html"

// Chrome stores alpha in 8 bits, so 0.045 reads back as 0.043. Both sides are snapped the same way before comparing.
const snap = (value: string) =>
  value.replace(/rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/g, (_, r, g, b, a) => `rgba(${r}, ${g}, ${b}, ${(Math.round(+a * 255) / 255).toFixed(2)})`)
const white = (a: number) => snap(`rgba(255, 255, 255, ${a})`)

async function style(target: Locator, ...props: string[]) {
  return target.evaluate((el, names) => {
    const cs = getComputedStyle(el)
    return Object.fromEntries(names.map((n) => [n, cs.getPropertyValue(n)]))
  }, props).then((got) => Object.fromEntries(Object.entries(got).map(([k, v]) => [k, snap(v)])))
}

async function box(target: Locator) {
  const b = await target.boundingBox()
  if (!b) throw new Error("not visible")
  return { w: Math.round(b.width * 100) / 100, h: Math.round(b.height * 100) / 100, x: b.x, y: b.y }
}

const t = (page: Page, id: string) => page.getByTestId(id)

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" })
  await page.goto(fixture)
  await expect(t(page, "ib-24")).toBeVisible()
})

test("icon button: 24 and 28 squares, radii, colours, hover, pressed, disabled", async ({ page }) => {
  const small = t(page, "ib-24")
  const large = t(page, "ib-28")
  expect(await box(small)).toMatchObject({ w: 24, h: 24 })
  expect(await box(large)).toMatchObject({ w: 28, h: 28 })
  expect((await style(small, "border-top-left-radius"))["border-top-left-radius"]).toBe("6px")
  expect((await style(large, "border-top-left-radius"))["border-top-left-radius"]).toBe("7px")
  expect(await style(small, "background-color", "color")).toEqual({ "background-color": snap("rgba(0, 0, 0, 0)"), color: "rgb(169, 167, 176)" })
  expect(await box(small.locator("svg"))).toMatchObject({ w: 14, h: 14 })
  expect((await style(t(page, "ib-quiet"), "color")).color).toBe(white(0.38))
  expect((await style(t(page, "ib-disabled"), "color")).color).toBe("rgb(93, 91, 99)")
  expect((await style(t(page, "ib-open"), "background-color"))["background-color"]).toBe(white(0.11))
  await small.hover()
  await expect.poll(async () => (await style(small, "background-color", "color"))["background-color"]).toBe(white(0.045))
  expect((await style(small, "color")).color).toBe("rgb(236, 235, 239)")
})

test("buttons: heights, radii, fills, labels", async ({ page }) => {
  const read = async (id: string) =>
    style(
      t(page, id),
      "height",
      "border-top-left-radius",
      "background-color",
      "color",
      "font-size",
      "font-weight",
      "line-height",
      "padding-left",
      "padding-right",
      "border-top-width",
      "border-top-color",
    )
  const primary = await read("btn-primary")
  expect(primary).toMatchObject({
    height: "28px",
    "border-top-left-radius": "7px",
    "background-color": "rgb(236, 235, 239)",
    color: "rgb(23, 21, 30)",
    "font-size": "12px",
    "font-weight": "600",
    "line-height": "16px",
    "padding-left": "12px",
    "padding-right": "12px",
  })
  expect(await read("btn-accent")).toMatchObject({ height: "28px", "background-color": "rgb(124, 92, 230)", color: "rgb(255, 255, 255)", "font-weight": "600" })
  expect(await read("btn-secondary")).toMatchObject({
    height: "28px",
    "border-top-left-radius": "7px",
    "background-color": snap("rgba(0, 0, 0, 0)"),
    color: "rgb(236, 235, 239)",
    "font-weight": "500",
    "padding-left": "10px",
    "border-top-width": "1px",
    "border-top-color": white(0.12),
  })
  expect(await read("btn-ghost")).toMatchObject({ color: "rgb(169, 167, 176)", "border-top-width": "0px", "font-weight": "500" })
  expect(await read("btn-danger")).toMatchObject({ color: "rgb(238, 131, 136)", "border-top-color": snap("rgba(238, 131, 136, 0.45)") })
  expect(await read("btn-tint")).toMatchObject({
    height: "24px",
    "border-top-left-radius": "6px",
    "background-color": snap("rgba(182, 159, 247, 0.11)"),
    color: "rgb(182, 159, 247)",
    "border-top-color": snap("rgba(182, 159, 247, 0.28)"),
    "padding-left": "10px",
  })
  expect(await read("btn-primary-24")).toMatchObject({ height: "24px", "border-top-left-radius": "6px" })
  expect(await read("btn-secondary-22")).toMatchObject({ height: "22px", "font-size": "11px", "line-height": "14px", "padding-left": "8px" })
  expect(await read("btn-primary-20")).toMatchObject({ height: "20px" })
  // An outline button that is off dims its word only.
  const off = await style(t(page, "btn-disabled"), "opacity", "color", "border-top-color")
  expect([off.opacity, off.color]).toEqual(["1", "rgb(93, 91, 99)"])
  expect(off["border-top-color"]).toBe((await style(t(page, "btn-secondary"), "border-top-color"))["border-top-color"])
  await t(page, "btn-primary").hover()
  await expect.poll(async () => (await style(t(page, "btn-primary"), "background-color"))["background-color"]).toBe("rgb(255, 255, 255)")
  await t(page, "btn-secondary").hover()
  await expect.poll(async () => (await style(t(page, "btn-secondary"), "background-color"))["background-color"]).toBe(white(0.045))
  await t(page, "btn-tint").hover()
  await expect.poll(async () => (await style(t(page, "btn-tint"), "background-color"))["background-color"]).toBe(snap("rgba(182, 159, 247, 0.16)"))
})

test("chips: blend, header and tool geometry and states", async ({ page }) => {
  const blend = t(page, "chip-blend")
  expect(await style(blend, "height", "padding-left", "padding-right", "border-top-left-radius", "column-gap", "font-size", "line-height", "background-color", "color")).toEqual({
    height: "24px",
    "padding-left": "6px",
    "padding-right": "6px",
    "border-top-left-radius": "6px",
    "column-gap": "5px",
    "font-size": "12px",
    "line-height": "16px",
    "background-color": snap("rgba(0, 0, 0, 0)"),
    color: "rgb(169, 167, 176)",
  })
  expect(await box(blend.locator('[data-slot="chevron"] svg'))).toMatchObject({ w: 12, h: 12 })
  expect((await style(blend.locator('[data-slot="chevron"]'), "color", "margin-left"))).toEqual({ color: "rgb(149, 146, 156)", "margin-left": "-1px" })
  const open = t(page, "chip-blend-open")
  expect(await style(open, "background-color", "color")).toEqual({ "background-color": white(0.11), color: "rgb(236, 235, 239)" })
  await blend.hover()
  await expect.poll(async () => (await style(blend, "background-color"))["background-color"]).toBe(white(0.045))

  const header = t(page, "chip-header")
  expect(await style(header, "height", "margin-top", "padding-left", "border-top-width", "border-top-color", "border-top-left-radius", "column-gap", "background-color", "font-size", "line-height")).toMatchObject({
    height: "22px",
    "margin-top": "1px",
    "padding-left": "7px",
    "border-top-width": "1px",
    "border-top-color": white(0.07),
    "border-top-left-radius": "6px",
    "column-gap": "6px",
    "background-color": white(0.025),
    "font-size": "11px",
    "line-height": "14px",
  })
  expect((await style(header, "font-family"))["font-family"]).toContain("SF Mono")
  expect((await box(header)).h).toBe(22)
  expect(await style(t(page, "chip-header-open"), "background-color", "border-top-color", "color")).toEqual({
    "background-color": white(0.11),
    "border-top-color": white(0.12),
    color: "rgb(236, 235, 239)",
  })
  await header.hover()
  await expect.poll(async () => (await style(header, "border-top-color"))["border-top-color"]).toBe(white(0.12))
  expect((await style(header, "color")).color).toBe("rgb(236, 235, 239)")

  const tool = t(page, "chip-tool")
  expect(await style(tool, "height", "padding-left", "padding-right", "border-top-width", "border-top-color", "border-top-left-radius", "column-gap", "color")).toEqual({
    height: "24px",
    "padding-left": "6px",
    "padding-right": "7px",
    "border-top-width": "1px",
    "border-top-color": snap("rgba(0, 0, 0, 0)"),
    "border-top-left-radius": "6px",
    "column-gap": "5px",
    color: "rgb(169, 167, 176)",
  })
  await tool.hover()
  await expect.poll(async () => (await style(tool, "border-top-color"))["border-top-color"]).toBe(white(0.06))
  expect((await style(tool, "color")).color).toBe("rgb(236, 235, 239)")
  const active = t(page, "chip-tool-active")
  expect(await style(active, "background-color", "border-top-color", "color")).toEqual({
    "background-color": snap("rgba(182, 159, 247, 0.11)"),
    "border-top-color": snap("rgba(182, 159, 247, 0.28)"),
    color: "rgb(182, 159, 247)",
  })
  expect((await style(active.locator('[data-slot="glyph"]'), "color")).color).toBe("rgb(182, 159, 247)")
})

test("badge and key chip", async ({ page }) => {
  const neutral = t(page, "badge-neutral")
  expect(await style(neutral, "height", "min-width", "padding-left", "border-top-left-radius", "font-size", "font-weight", "background-color", "color", "font-variant-numeric")).toMatchObject({
    height: "14px",
    "min-width": "14px",
    "padding-left": "3px",
    "border-top-left-radius": "4px",
    "font-size": "10px",
    "font-weight": "600",
    "background-color": white(0.07),
    color: white(0.64),
    "font-variant-numeric": "tabular-nums",
  })
  expect((await style(neutral, "font-family"))["font-family"]).toContain("SF Mono")
  expect(await style(t(page, "badge-accent"), "background-color", "color")).toEqual({ "background-color": snap("rgba(182, 159, 247, 0.14)"), color: "rgb(182, 159, 247)" })
  expect(await style(t(page, "badge-needs"), "background-color", "color")).toEqual({ "background-color": snap("rgba(226, 171, 87, 0.16)"), color: "rgb(226, 171, 87)" })
  expect((await box(t(page, "badge-wide"))).w).toBeGreaterThan(14)
  expect((await box(neutral)).w).toBe(14)

  const kbd = t(page, "kbd")
  expect(await style(kbd, "height", "padding-left", "border-top-left-radius", "border-top-width", "border-top-color", "font-size", "line-height", "color")).toEqual({
    height: "18px",
    "padding-left": "5px",
    "border-top-left-radius": "4px",
    "border-top-width": "1px",
    "border-top-color": white(0.12),
    "font-size": "11px",
    "line-height": "14px",
    color: "rgb(169, 167, 176)",
  })
})

test("tooltip: 300 ms delay, fill, text, padding, radius, shortcut", async ({ page }) => {
  const trigger = t(page, "tip-trigger")
  await trigger.hover()
  await page.waitForTimeout(120)
  await expect(page.locator('[data-component="vxs-tooltip"]')).toHaveCount(0)
  const tip = page.locator('[data-component="vxs-tooltip"]')
  await expect(tip).toBeVisible()
  expect(await style(tip, "background-color", "color", "padding-left", "padding-top", "border-top-left-radius", "font-size", "line-height", "box-shadow")).toMatchObject({
    "background-color": "rgb(54, 51, 66)",
    color: "rgb(236, 235, 239)",
    "padding-left": "8px",
    "padding-top": "4px",
    "border-top-left-radius": "6px",
    "font-size": "12px",
    "line-height": "16px",
  })
  expect((await style(tip.locator('[data-slot="keys"]'), "color")).color).toBe("rgb(169, 167, 176)")
  await expect(tip).toContainText("Hide sidebar")
  await expect(tip).toContainText("⌘B")
  const gap = await tip.evaluate((el) => {
    const a = el.querySelector('[data-slot="text"]')!.getBoundingClientRect()
    const b = el.querySelector('[data-slot="keys"]')!.getBoundingClientRect()
    return Math.round(b.left - a.right)
  })
  expect(gap).toBe(8)
})

test("switch: 32 x 18 track, 14 px thumb, inset 2, travel 14", async ({ page }) => {
  const off = t(page, "switch-off").locator('[data-slot="control"]')
  const on = t(page, "switch-on").locator('[data-slot="control"]')
  expect(await box(off)).toMatchObject({ w: 32, h: 18 })
  expect(await style(off, "border-top-left-radius", "background-color", "border-top-width", "border-top-color")).toEqual({
    "border-top-left-radius": "9px",
    "background-color": white(0.12),
    "border-top-width": "1px",
    "border-top-color": white(0.12),
  })
  expect(await style(on, "background-color", "border-top-color")).toEqual({ "background-color": "rgb(124, 92, 230)", "border-top-color": snap("rgba(0, 0, 0, 0)") })
  const thumbOff = t(page, "switch-off").locator('[data-slot="thumb"]')
  const thumbOn = t(page, "switch-on").locator('[data-slot="thumb"]')
  expect(await box(thumbOff)).toMatchObject({ w: 14, h: 14 })
  expect(await style(thumbOff, "background-color", "box-shadow", "border-top-left-radius")).toMatchObject({
    "background-color": "rgb(244, 243, 247)",
    "box-shadow": "rgba(0, 0, 0, 0.35) 0px 1px 3px 0px",
    "border-top-left-radius": "50%",
  })
  const c = await box(off)
  const a = await box(thumbOff)
  const b = await box(thumbOn)
  expect(Math.round(a.x - c.x)).toBe(2)
  expect(Math.round(a.y - c.y)).toBe(2)
  const co = await box(on)
  expect(Math.round(co.x + co.w - (b.x + b.w))).toBe(2)
  // Toggling moves the thumb by 14 px.
  await t(page, "switch-off").locator('[data-slot="control"]').click()
  await expect.poll(async () => Math.round((await box(thumbOff)).x - c.x)).toBe(16)
  await expect(t(page, "switch-off").locator('[data-slot="control"]')).toHaveAttribute("data-checked", "")
})

test("segmented control: 26 track, 22 segments, sliding thumb, disabled 40%", async ({ page }) => {
  const track = t(page, "seg-text")
  expect(await box(track)).toMatchObject({ h: 26 })
  expect(await style(track, "border-top-left-radius", "background-color", "border-top-color", "border-top-width", "padding-top")).toEqual({
    "border-top-left-radius": "8px",
    "background-color": white(0.05),
    "border-top-color": white(0.07),
    "border-top-width": "1px",
    "padding-top": "1px",
  })
  const items = track.locator('[data-slot="item"]')
  expect(await box(items.nth(0))).toMatchObject({ h: 22 })
  expect(await style(items.nth(0), "padding-left", "border-top-left-radius", "color", "font-size", "line-height")).toEqual({
    "padding-left": "8px",
    "border-top-left-radius": "6px",
    color: "rgb(169, 167, 176)",
    "font-size": "12px",
    "line-height": "16px",
  })
  expect((await style(items.nth(1), "color")).color).toBe("rgb(236, 235, 239)")
  expect((await style(items.nth(2), "opacity")).opacity).toBe("0.4")
  const thumb = track.locator('[data-slot="thumb"]')
  await expect.poll(async () => (await style(thumb, "opacity")).opacity).toBe("1")
  expect(await style(thumb, "background-color", "border-top-left-radius", "height")).toEqual({
    "background-color": white(0.1),
    "border-top-left-radius": "6px",
    height: "22px",
  })
  const second = await box(items.nth(1))
  await expect.poll(async () => Math.round((await box(thumb)).x)).toBe(Math.round(second.x))
  expect((await box(thumb)).w).toBeCloseTo(second.w, 0)
  await items.nth(0).click()
  const first = await box(items.nth(0))
  await expect.poll(async () => Math.round((await box(thumb)).x)).toBe(Math.round(first.x))
  await expect(items.nth(0)).toHaveAttribute("aria-pressed", "true")
  // Icon-only variant: 26 x 22 segments in a 56 x 26 track (FRAME 3.1).
  const icons = t(page, "seg-icons")
  expect(await box(icons)).toMatchObject({ w: 56, h: 26 })
  expect(await box(icons.locator('[data-slot="item"]').first())).toMatchObject({ w: 26, h: 22 })
})

test("text field: 28 tall, fill, border, placeholder, focus border", async ({ page }) => {
  const input = page.getByLabel("Search sessions")
  const wrap = input.locator("..")
  expect(await box(wrap)).toMatchObject({ h: 28, w: 240 })
  expect(await style(wrap, "padding-left", "border-top-left-radius", "background-color", "border-top-color", "font-size", "line-height", "color")).toEqual({
    "padding-left": "10px",
    "border-top-left-radius": "7px",
    "background-color": white(0.045),
    "border-top-color": white(0.07),
    "font-size": "13px",
    "line-height": "18px",
    color: "rgb(236, 235, 239)",
  })
  const placeholder = await input.evaluate((el) => getComputedStyle(el, "::placeholder").color)
  expect(placeholder).toBe("rgb(149, 146, 156)")
  await input.focus()
  await expect.poll(async () => (await style(wrap, "border-top-color"))["border-top-color"]).toBe(snap("rgba(182, 159, 247, 0.45)"))
  // No outline ring on the input itself.
  expect((await style(input, "outline-style"))["outline-style"]).toBe("none")
  expect((await style(wrap, "outline-style"))["outline-style"]).toBe("none")
})

test("rows: pill geometry, states, densities and two lines", async ({ page }) => {
  const row = t(page, "row")
  expect(await box(row)).toMatchObject({ h: 28, w: 248 })
  expect(await style(row, "padding-left", "padding-right", "border-top-left-radius", "column-gap", "color", "font-size", "line-height", "font-weight", "background-color")).toEqual({
    "padding-left": "10px",
    "padding-right": "10px",
    "border-top-left-radius": "7px",
    "column-gap": "8px",
    color: "rgb(189, 187, 196)",
    "font-size": "13px",
    "line-height": "18px",
    "font-weight": "400",
    "background-color": snap("rgba(0, 0, 0, 0)"),
  })
  const glyph = row.locator('[data-slot="glyph"]')
  const rb = await box(row)
  const gb = await box(glyph)
  expect(gb).toMatchObject({ w: 16, h: 16 })
  expect(Math.round(gb.x - rb.x)).toBe(10)
  expect(Math.round((await box(row.locator('[data-slot="label"]'))).x - rb.x)).toBe(34)
  expect((await style(glyph, "color")).color).toBe("rgb(169, 167, 176)")
  // Meta ends 10 px from the pill edge.
  const meta = t(page, "row-meta").locator('[data-slot="meta"]')
  const mrow = await box(t(page, "row-meta"))
  const mm = await box(meta)
  expect(Math.round(mrow.x + mrow.w - (mm.x + mm.w))).toBe(10)
  expect(await style(meta, "font-size", "line-height", "color", "font-variant-numeric")).toEqual({
    "font-size": "11px",
    "line-height": "14px",
    color: "rgb(149, 146, 156)",
    "font-variant-numeric": "tabular-nums",
  })
  // Selected.
  const selected = t(page, "row-selected")
  expect(await style(selected, "background-color", "color", "box-shadow", "font-weight")).toEqual({
    "background-color": white(0.085),
    color: "rgb(236, 235, 239)",
    "box-shadow": snap("rgba(255, 255, 255, 0.025) 0px 0px 0px 1px inset"),
    "font-weight": "400",
  })
  await expect(selected).toHaveAttribute("aria-current", "page")
  expect((await style(selected.locator('[data-slot="meta"]'), "color")).color).toBe("rgb(169, 167, 176)")
  // Hover and emphasis.
  await row.hover()
  await expect.poll(async () => (await style(row, "background-color"))["background-color"]).toBe(white(0.045))
  expect((await style(t(page, "row-emphasis"), "color", "font-weight"))).toEqual({ color: "rgb(236, 235, 239)", "font-weight": "400" })
  expect((await style(t(page, "row-emphasis").locator('[data-slot="label"]'), "mask-image"))["mask-image"]).toContain("linear-gradient")
  expect((await box(t(page, "row-emphasis"))).h).toBe(28)
  // Two lines and densities.
  const two = t(page, "row-two")
  expect((await box(two)).h).toBe(44)
  expect(await style(two.locator('[data-slot="line2"]'), "font-size", "line-height", "color")).toEqual({ "font-size": "12px", "line-height": "16px", color: "rgb(169, 167, 176)" })
  expect((await box(t(page, "row-compact"))).h).toBe(26)
  expect((await box(t(page, "row-comfortable"))).h).toBe(32)
})

test("focus rings follow SIG 5.11", async ({ page }) => {
  // Buttons and chips: a 2 px outline at 2 px offset in --vxs-focus.
  await page.keyboard.press("Tab")
  const first = page.locator(":focus")
  await expect(first).toHaveAttribute("data-testid", "ib-24")
  expect(await style(first, "outline-style", "outline-width", "outline-offset", "outline-color")).toEqual({
    "outline-style": "solid",
    "outline-width": "2px",
    "outline-offset": "2px",
    "outline-color": "rgb(182, 159, 247)",
  })
  await t(page, "btn-primary").focus()
  await page.keyboard.press("Shift+Tab")
  await page.keyboard.press("Tab")
  expect(await style(t(page, "btn-primary"), "outline-style", "outline-width", "outline-color")).toEqual({
    "outline-style": "solid",
    "outline-width": "2px",
    "outline-color": "rgb(182, 159, 247)",
  })
  await t(page, "chip-blend").focus()
  await page.keyboard.press("Shift+Tab")
  await page.keyboard.press("Tab")
  expect(await style(t(page, "chip-blend"), "outline-style", "outline-width", "outline-offset")).toEqual({
    "outline-style": "solid",
    "outline-width": "2px",
    "outline-offset": "2px",
  })
  // Rows: no outline, an inset ring at 85% of --vxs-focus.
  const row = t(page, "row")
  await row.focus()
  await page.keyboard.press("Shift+Tab")
  await page.keyboard.press("Tab")
  expect(await style(row, "outline-style", "box-shadow")).toEqual({
    "outline-style": "none",
    // color-mix(in srgb, #b69ff7 85%, transparent) serialises as a srgb color.
    "box-shadow": "color(srgb 0.713726 0.623529 0.968627 / 0.85) 0px 0px 0px 2px inset",
  })
  // Segments and the switch track.
  const seg = t(page, "seg-text").locator('[data-slot="item"]').first()
  await seg.focus()
  await page.keyboard.press("Shift+Tab")
  await page.keyboard.press("Tab")
  expect(await style(seg, "outline-style", "outline-width", "outline-offset")).toEqual({
    "outline-style": "solid",
    "outline-width": "2px",
    "outline-offset": "2px",
  })
  const control = t(page, "switch-off").locator('[data-slot="control"]')
  await t(page, "switch-off").locator("input").focus()
  await page.keyboard.press("Shift+Tab")
  await page.keyboard.press("Tab")
  expect(await style(control, "outline-style", "outline-width", "outline-offset")).toEqual({
    "outline-style": "solid",
    "outline-width": "2px",
    "outline-offset": "2px",
  })
})

test("flag off draws no Signature recipe styling", async ({ page }) => {
  await page.evaluate(() => {
    delete document.documentElement.dataset.shell
  })
  // Every recipe rule starts with html[data-shell="signature"], so nothing is left but legacy defaults.
  expect((await style(t(page, "ib-24"), "border-top-left-radius"))["border-top-left-radius"]).toBe("0px")
  expect((await style(t(page, "btn-primary"), "height"))["height"]).not.toBe("28px")
  const wrap = page.getByLabel("Search sessions").locator("..")
  expect((await style(wrap, "border-top-left-radius"))["border-top-left-radius"]).toBe("0px")
  expect((await style(t(page, "row"), "border-top-left-radius"))["border-top-left-radius"]).toBe("0px")
})
