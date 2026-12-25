// The see-through sidebar of the desktop app (specs/1-concept.md 8.2 and 8.3), in a browser: the attribute the desktop
// app sets is put on the page here, and a screenshot without the browser's white shows what a window's wallpaper would.
// That a real window has a real material is checked by hand (build/status/window-material.md).
// Run: bunx playwright test e2e/signature/window-material.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import scenario, { installScenario } from "../tools/signature-scenarios/base"
import sidebarScenario from "../tools/signature-scenarios/sidebar"
import { seedSignature } from "./flag"

const SIDEBAR_KEY = "vector.global.dat:shell.sidebar"
const FRAME_KEY = "vector.shell.window-frame.v1"
const TINT = { vibrancy: [33, 30, 43, 219], mica: [33, 30, 43, 214] } as const
const SOLID = [33, 30, 43, 255]

type Mode = "expanded" | "rail" | "hidden"
type Material = "vibrancy" | "mica" | "solid"

test.use({ colorScheme: "dark" })

async function open(
  page: Page,
  input: {
    mode?: Mode
    inset?: boolean
    route?: "session" | "new-session" | "home"
    path?: string
    before?: () => Promise<unknown>
  } = {},
) {
  const setup = scenario()
  await page.setViewportSize({ width: 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await input.before?.()
  await seedSignature(page, {
    storage: {
      ...setup.storage,
      [SIDEBAR_KEY]: JSON.stringify({ mode: input.mode ?? "expanded" }),
      ...(input.inset ? { [FRAME_KEY]: "inset" } : {}),
    },
  })
  await page.goto(input.path ?? setup.paths[input.route ?? "session"])
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const wear = (page: Page, material: Material) =>
  page.evaluate((value) => document.documentElement.setAttribute("data-vxs-material", value), material)

/** What of the page is not fully painted: the box around it, and the colour with its opacity (0 to 255) at `points`. */
async function seen(page: Page, points: [x: number, y: number][] = []) {
  const shot = (await page.screenshot({ omitBackground: true, animations: "disabled" })).toString("base64")
  const reader = await page.context().newPage()
  const result = await reader.evaluate(
    async (input) => {
      const bytes = Uint8Array.from(atob(input.shot), (char) => char.charCodeAt(0))
      const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }))
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!
      context.drawImage(bitmap, 0, 0)
      const { data, width, height } = context.getImageData(0, 0, bitmap.width, bitmap.height)
      const box = { left: width, top: height, right: 0, bottom: 0 }
      const clear = (x: number, y: number) => data[(y * width + x) * 4 + 3] < 255
      for (let y = 0; y < height; y += 1)
        for (let x = 0; x < width; x += 1) {
          if (!clear(x, y)) continue
          box.left = Math.min(box.left, x)
          box.top = Math.min(box.top, y)
          box.right = Math.max(box.right, x + 1)
          box.bottom = Math.max(box.bottom, y + 1)
        }
      return {
        box: box.right ? box : undefined,
        points: input.points.map(([x, y]) => [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 4)]),
      }
    },
    { shot, points },
  )
  await reader.close()
  return result
}

/** The canvas gives back colours rounded by their opacity, so each channel may be 2 off. */
function expectColour(actual: number[], expected: readonly number[]) {
  expect(
    actual.map((value, index) => Math.abs(value - expected[index]) <= 2),
    `${actual} is not ${expected}`,
  ).toEqual([true, true, true, true])
}

const styles = (page: Page) =>
  page.evaluate(() => {
    const sidebar = getComputedStyle(document.querySelector("[data-vxs-sidebar]")!)
    return { background: sidebar.backgroundColor, filter: sidebar.backdropFilter }
  })

// The left edge has no text or row in it, and halfway down nothing of the glow at the sidebar's top and foot.
const EDGE: [number, number] = [2, 450]

for (const material of ["vibrancy", "mica"] as const) {
  for (const [mode, width] of [
    ["expanded", 300],
    ["rail", 52],
  ] as const) {
    test(`${material}, ${mode}: the sidebar alone lets the wallpaper through, by its tint`, async ({ page }) => {
      await open(page, { mode })
      await wear(page, material)
      const found = await seen(page, [EDGE])
      expect(found.box).toEqual({ left: 0, top: 0, right: width, bottom: 860 })
      expectColour(found.points[0], TINT[material])
      expect((await styles(page)).filter).toBe("none")
    })
  }
}

test("a hidden sidebar leaves nothing see-through", async ({ page }) => {
  await open(page, { mode: "hidden" })
  await wear(page, "vibrancy")
  expect((await seen(page)).box).toBeUndefined()
})

test("solid paints the sidebar and everything else, without a filter", async ({ page }) => {
  await open(page)
  await wear(page, "solid")
  const found = await seen(page, [EDGE])
  expect(found.box).toBeUndefined()
  expectColour(found.points[0], SOLID)
  expect(await styles(page)).toEqual({ background: "rgb(33, 30, 43)", filter: "none" })
})

test("the web build keeps its own fill and blur and is opaque", async ({ page }) => {
  await open(page)
  await expect(page.locator("html")).not.toHaveAttribute("data-vxs-material")
  expect(await styles(page)).toEqual({ background: "rgba(33, 30, 43, 0.86)", filter: "blur(20px) saturate(1.15)" })
  expect((await seen(page)).box).toBeUndefined()
  // The page's own word, before the window's: today's solid set.
  await page.evaluate(() => document.documentElement.setAttribute("data-vxs-glass", "off"))
  expect(await styles(page)).toEqual({ background: "rgb(33, 30, 43)", filter: "none" })
})

for (const route of ["home", "new-session"] as const)
  test(`${route}: the wallpaper stays inside the sidebar`, async ({ page }) => {
    await open(page, { route })
    await wear(page, "vibrancy")
    expect((await seen(page)).box).toEqual({ left: 0, top: 0, right: 300, bottom: 860 })
  })

test("full views, the palette and the quick tour show no wallpaper beside the sidebar", async ({ page }) => {
  await open(page)
  await wear(page, "vibrancy")
  for (const place of ["settings/appearance", "artifacts", "automations"]) {
    await page.evaluate((to) => {
      history.pushState(null, "", to)
      dispatchEvent(new PopStateEvent("popstate"))
    }, `/place/${place}`)
    await expect(page.locator("[data-vxs-stage]")).toBeVisible()
    await page.waitForTimeout(300)
    expect((await seen(page)).box, place).toEqual({ left: 0, top: 0, right: 300, bottom: 860 })
  }
  const mod = await page.evaluate(() => (/(Mac|iPhone|iPad)/.test(navigator.platform) ? "Meta" : "Control"))
  await page.keyboard.press(`${mod}+k`)
  await expect(page.getByPlaceholder("Search files, commands, and sessions")).toBeVisible()
  expect((await seen(page)).box, "palette").toEqual({ left: 0, top: 0, right: 300, bottom: 860 })
  await page.getByPlaceholder("Search files, commands, and sessions").fill("Take the tour")
  await page.getByRole("dialog").getByText("Take the tour", { exact: true }).click()
  await expect(page.locator("[data-vxs-tour]")).toBeVisible()
  expect((await seen(page)).box, "tour").toEqual({ left: 0, top: 0, right: 300, bottom: 860 })
})

test("the strip of the desktop app is solid, and the wallpaper starts under it", async ({ page }) => {
  await open(page)
  await wear(page, "mica")
  await page.evaluate(() => {
    document.documentElement.setAttribute("data-vector-native-chrome", "windows")
    document.documentElement.style.setProperty("--vector-native-chrome-height", "40px")
    const strip = document.createElement("div")
    strip.dataset.vectorNativeWindowChrome = ""
    document.body.append(strip)
  })
  const found = await seen(page, [[100, 20]])
  expect(found.box).toEqual({ left: 0, top: 40, right: 300, bottom: 860 })
  expectColour(found.points[0], [41, 38, 52, 255])
})

test("the window follows a sidebar that is hidden and shown again", async ({ page }) => {
  await open(page)
  await wear(page, "mica")
  const mod = await page.evaluate(() => (/(Mac|iPhone|iPad)/.test(navigator.platform) ? "Meta" : "Control"))
  await page.keyboard.press(`${mod}+b`)
  await expect(page.locator("[data-vxs-sidebar]")).toHaveCount(0)
  expect((await seen(page)).box).toBeUndefined()
  await page.keyboard.press(`${mod}+b`)
  await expect(page.locator("[data-vxs-sidebar]")).toBeVisible()
  expect((await seen(page)).box).toEqual({ left: 0, top: 0, right: 300, bottom: 860 })
})

test("inset card: the sidebar and the strip are one surface, and the card stays painted", async ({ page }) => {
  await open(page, { inset: true })
  await wear(page, "vibrancy")
  // In the sidebar and on its edge, then in the strip and in the card's round corner, each with the sidebar's place at
  // the same height: the purple of the top runs through both. The last point is in the card.
  const points: [number, number][] = [EDGE, [299, 450], [900, 3], [2, 3], [301, 9], [2, 9], [900, 60]]
  const found = await seen(page, points)
  expect(found.box).toEqual({ left: 0, top: 0, right: 1360, bottom: 860 })
  for (const point of found.points.slice(0, 2)) expectColour(point, TINT.vibrancy)
  expectColour(found.points[2], found.points[3])
  expectColour(found.points[4], found.points[5])
  expect(found.points[6][3]).toBe(255)

  await wear(page, "solid")
  const solid = await seen(page, points)
  expect(solid.box).toBeUndefined()
  for (const point of solid.points.slice(0, 2)) expectColour(point, SOLID)
  expectColour(solid.points[2], solid.points[3])
  expectColour(solid.points[4], solid.points[5])
})

test("a bar above the stage is painted, flush and inset", async ({ page }) => {
  await open(page, {
    before: () =>
      page.route(/\/config\/prompt-trust(?:\?|$)/, (route) =>
        route.fulfill({
          status: 200,
          headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
          contentType: "application/json",
          body: JSON.stringify({ held: ["/Users/you/.vector/AGENTS.md"], files: [] }),
        }),
      ),
  })
  const bar = page.locator('[data-component="prompt-trust-banner"]')
  await expect(bar).toBeVisible()
  // Nothing of the question or of its files is under the sidebar.
  await bar.getByRole("button", { expanded: false }).click()
  expect((await bar.locator("li").boundingBox())!.x).toBe(316)
  expect((await bar.locator("span").first().boundingBox())!.x).toBe(316)
  await bar.getByRole("button", { expanded: true }).click()
  await wear(page, "vibrancy")
  const at = await bar.boundingBox()
  const middle: [number, number] = [1000, Math.round(at!.y + 3)]
  const flush = await seen(page, [middle])
  expect(flush.box).toEqual({ left: 0, top: 0, right: 300, bottom: 860 })
  await page.evaluate(() => document.documentElement.setAttribute("data-vxs-window", "inset"))
  const inset = await seen(page, [middle])
  expectColour(inset.points[0], flush.points[0])
})

test("over Settings, a bar that comes late starts at the navigation's edge, also after the window got narrow", async ({
  page,
}) => {
  await open(page, {
    path: "/place/settings",
    before: () =>
      page.route(/\/config\/prompt-trust(?:\?|$)/, async (route) => {
        await new Promise((done) => setTimeout(done, 2_000))
        await route.fulfill({
          status: 200,
          headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
          contentType: "application/json",
          body: JSON.stringify({ held: ["/Users/you/.vector/AGENTS.md"], files: [] }),
        })
      }),
  })
  const bar = page.locator('[data-component="prompt-trust-banner"]')
  const place = async () => {
    const box = (await bar.boundingBox())!
    return [box.x, box.x + box.width]
  }
  await expect(bar).toBeVisible()
  await expect.poll(place).toEqual([300, 1360])
  await page.setViewportSize({ width: 700, height: 860 })
  await expect.poll(place).toEqual([52, 700])
  await page.setViewportSize({ width: 1360, height: 860 })
  await expect.poll(place).toEqual([300, 1360])
})

test.describe("where translucency would hurt, the sidebar is solid under a material too", () => {
  for (const [attribute, value] of [
    ["data-vxs-glass", "off"],
    ["data-vector-glass", "false"],
    ["data-vector-launch-tier", "lite"],
    ["data-vector-high-contrast", "true"],
  ])
    test(`${attribute}="${value}"`, async ({ page }) => {
      await open(page)
      await wear(page, "vibrancy")
      await page.evaluate(([name, to]) => document.documentElement.setAttribute(name, to), [attribute, value])
      // A light system has a tint of its own.
      for (const colorScheme of ["dark", "light"] as const) {
        await page.emulateMedia({ colorScheme })
        expect((await seen(page)).box).toBeUndefined()
        expect((await styles(page)).background).toBe("rgb(33, 30, 43)")
      }
    })

  for (const [name, value] of [
    ["prefers-reduced-transparency", "reduce"],
    ["prefers-contrast", "more"],
  ])
    test(`${name}: ${value}`, async ({ page }) => {
      await open(page)
      const session = await page.context().newCDPSession(page)
      await session.send("Emulation.setEmulatedMedia", { features: [{ name, value }] })
      for (const material of ["vibrancy", "mica"] as const) {
        await wear(page, material)
        expect((await seen(page)).box).toBeUndefined()
        expect((await styles(page)).background).toBe("rgb(33, 30, 43)")
      }
      const token = await page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue("--vxs-text-3"),
      )
      expect(token.trim()).toBe(name === "prefers-contrast" ? "#d5d3da" : "#95929c")
    })

  test("forced colours give the sidebar an edge and the current row an outline", async ({ page }) => {
    await open(page)
    await page.emulateMedia({ forcedColors: "active" })
    await wear(page, "solid")
    expect((await seen(page)).box).toBeUndefined()
    const drawn = await page.evaluate(() => {
      const row = document.querySelector('[data-vxs-sidebar] [data-component="vxs-tree-row"][aria-current="page"]')!
      return {
        edge: getComputedStyle(document.querySelector("[data-vxs-sidebar]")!).borderRightWidth,
        row: getComputedStyle(row).outlineStyle,
      }
    })
    expect(drawn).toEqual({ edge: "1px", row: "solid" })
  })
})

// The brightest a dark system's material gets, and a light system's own (specs/1-concept.md 5.1).
for (const [scheme, wall] of [
  ["dark", "#6A6670"],
  ["light", "#F3F3F3"],
] as const)
  test(`over the brightest material of a ${scheme} system every word in the sidebar can be read`, async ({ page }) => {
    const setup = sidebarScenario()
    await page.setViewportSize({ width: 1360, height: 1000 })
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" })
    await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
    await seedSignature(page, { storage: setup.storage })
    await page.goto(setup.paths.session)
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    await expect(page.locator('[data-vxs-part="live"] [data-slot="count"]')).toBeVisible()
    await expect(page.locator('[data-vxs-sidebar] [aria-current="page"] [data-slot="del"]')).toBeVisible()
    await page.addStyleTag({
      content: `html::before { content: ""; position: fixed; inset: 0; z-index: -1; background: ${wall}; }`,
    })
    for (const material of ["vibrancy", "mica"] as const) {
      await wear(page, material)
      const words = await page.evaluate(() => {
        // The colours fade over when the material comes.
        document.getAnimations().forEach((item) => item.effect?.getTiming().iterations !== Infinity && item.finish())
        const walker = document.createTreeWalker(document.querySelector("[data-vxs-sidebar]")!, NodeFilter.SHOW_TEXT)
        const nodes = Array.from({ length: 2_000 }, () => walker.nextNode()).filter(
          (node) => !!node?.textContent?.trim(),
        )
        return nodes.flatMap((node) => {
          const element = node!.parentElement!
          const range = document.createRange()
          range.selectNodeContents(node!)
          const box = range.getBoundingClientRect()
          const at = [Math.round(box.left - 2), Math.round(box.top + box.height / 2)] as [number, number]
          // Only what shows: its own colour stands right there, and just left of it the ground it stands on.
          if (!element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || box.width < 1) return []
          if (!element.contains(document.elementFromPoint(box.left + 1, at[1]))) return []
          return [{ text: node!.textContent!.trim(), colour: getComputedStyle(element).color, at }]
        })
      })
      expect(words.length).toBeGreaterThan(20)
      const ground = (
        await seen(
          page,
          words.map((word) => word.at),
        )
      ).points
      const poor = words.flatMap((word, index) => {
        const ratio = contrast(word.colour.match(/[\d.]+/g)!.map(Number), ground[index])
        return ratio < 4.5 ? [`${word.text} ${ratio.toFixed(2)}`] : []
      })
      expect({ material, poor }).toEqual({ material, poor: [] })
    }
  })

/** WCAG 2.2: the text's colour, over the ground where it is see-through, against that ground. */
function contrast(text: number[], ground: number[]) {
  const luminance = (colour: number[]) =>
    colour
      .slice(0, 3)
      .map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4))
      .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0)
  const over = [0, 1, 2].map((index) => text[index] * (text[3] ?? 1) + ground[index] * (1 - (text[3] ?? 1)))
  const [dark, light] = [luminance(over), luminance(ground)].sort((a, b) => a - b)
  return (light + 0.05) / (dark + 0.05)
}

// The system's material is light there, and the page stays dark (window-material.css).
test("on a light system the tint is stronger", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" })
  await open(page)
  await wear(page, "vibrancy")
  expectColour((await seen(page, [EDGE])).points[0], [33, 30, 43, 242])
  await wear(page, "mica")
  expectColour((await seen(page, [EDGE])).points[0], [33, 30, 43, 242])
})
