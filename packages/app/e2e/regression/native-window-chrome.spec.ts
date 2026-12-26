import { expect, test } from "@playwright/test"
import { readFile } from "node:fs/promises"
import { nativeWindowChromeLayout } from "../../src/components/native-window-chrome-layout"

const stylesheet = await readFile(new URL("../../src/components/native-window-chrome.css", import.meta.url), "utf8")
const signature = (
  await Promise.all(
    [
      "frame/frame.css",
      "frame/session-tabs.css",
      "sidebar/sidebar.css",
      "sidebar/tree/tree.css",
      "screens/workflows/runs/runs.css",
      "screens/workflows/review/review.css",
      "screens/help-drawer/help-drawer.css",
      "screens/engine-stopped/engine-stopped.css",
    ].map((path) => readFile(new URL(`../../src/signature/${path}`, import.meta.url), "utf8")),
  )
).join("\n")

for (const os of ["macos", "windows"] as const) {
  test(`${os} native chrome protects every fullscreen surface without session tabs`, async ({ page }) => {
    const layout = nativeWindowChromeLayout({ enabled: true, platform: "desktop", os })!
    await page.setContent(`
      <html data-vector-native-chrome="${os}" style="--vector-native-chrome-height:${layout.height}px">
      <style>*{box-sizing:border-box}html,body{margin:0;height:100%}
        [data-vector-shell]{height:100%;display:flex;flex-direction:column}
        [data-vector-navigation]{position:fixed;inset:0 auto 0 0;width:280px;padding-top:48px}
        [data-vector-codespace],[data-component=dialog-v2],[data-component=dialog-overlay],[data-vector-agent-launcher-overlay],[data-vector-pull-requests]{position:fixed;inset:0}
        [data-vector-agent-launcher-overlay]{display:flex;align-items:center;padding:20px}
        [data-vector-agent-launcher]{height:100vh;overflow:auto}
        [data-vector-floating-sidebar-toggle]{position:fixed;top:11px}
        ${stylesheet}</style>
      <div data-vector-native-window-chrome><div data-vector-native-window-drag style="left:${layout.left}px;right:${layout.right}px"></div></div>
      <div data-vector-shell><main><button>Home</button><button>Agent</button></main></div>
      <nav data-vector-navigation><button>Agent / Editor</button></nav>
      <button data-vector-floating-sidebar-toggle>Show sidebar</button>
      </html>`)
    const chrome = page.locator("[data-vector-native-window-chrome]")
    await expect(chrome).toHaveCSS("height", "40px")
    await expect(page.locator("[data-vector-native-window-drag]")).toHaveCSS("app-region", "drag")
    expect((await page.locator("main").boundingBox())!.y).toBe(40)
    expect((await page.locator("nav").boundingBox())!.y).toBe(40)
    await expect(page.locator("nav")).toHaveCSS("padding-top", "0px")
    await page.locator("nav").evaluate((element) => {
      element.style.display = "none"
    })
    expect((await page.locator("[data-vector-floating-sidebar-toggle]").boundingBox())!.y).toBe(51)

    for (const surface of [
      "<div data-vector-codespace>Editor file tabs</div>",
      '<div data-component="dialog-v2" data-variant="settings"><div data-slot="dialog-container"><div data-slot="dialog-content" class="settings-v2-dialog">Settings</div></div></div>',
      "<div data-vector-agent-launcher-overlay><form data-vector-agent-launcher>Launch agent</form></div>",
      "<div data-vector-pull-requests>Vectorscope</div>",
      '<div data-component="dialog-overlay"></div>',
    ]) {
      await page.locator("body").evaluate((body, html) => body.insertAdjacentHTML("beforeend", html), surface)
      const overlay = page.locator("body > div").last()
      const bounds = (await overlay.boundingBox())!
      expect(bounds.y).toBe(40)
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(page.viewportSize()!.height)
      await expect(chrome).toHaveCSS("z-index", "2147483647")
      await overlay.evaluate((element) => element.remove())
    }
    await expect(page.locator('[data-slot="titlebar-tabs"]')).toHaveCount(0)
  })
}

test("native chrome styles do not change web geometry", async ({ page }) => {
  await page.setContent(
    `<style>body{margin:0}[data-vector-shell]{height:100vh;padding-top:0}${stylesheet}</style><div data-vector-shell>Home</div>`,
  )
  await expect(page.locator("[data-vector-shell]")).toHaveCSS("padding-top", "0px")
  await expect(page.locator("[data-vector-native-window-chrome]")).toHaveCount(0)
})

// The new design has no strip. The window's own buttons stand in the first row, in one line with Vector's: the Mac's at its
// start, those of Windows at its end, and what the row holds there stops before them.
for (const [os, zoom] of [
  ["macos", 1],
  ["macos", 2],
  ["windows", 1],
  ["windows", 2],
  ["windows", 0.5],
] as const) {
  test(`the new design starts at the window's top and keeps its buttons free: ${os}, zoom ${zoom}`, async ({
    page,
  }) => {
    const layout = nativeWindowChromeLayout({ enabled: true, platform: "desktop", os, zoom, signature: true })!
    await page.setViewportSize({ width: 1600, height: 800 })
    await page.setContent(`
      <html data-shell="signature" data-vector-native-chrome="${os}" style="--vector-native-chrome-height:${layout.height}px;--vxs-window-left:${layout.left}px;--vxs-window-right:${layout.right}px">
      <style>*{box-sizing:border-box}html,body{margin:0;height:100%}[data-vxs-shell]{height:100%;display:flex;flex-direction:column}
        [data-component=dialog-overlay]{position:fixed;inset:0}header{display:flex}button{flex:none;width:28px;height:28px;padding:0;border:0}
        ${signature}${stylesheet}</style>
      <div data-vxs-shell>
        <main data-vxs-stage><header data-vxs-header><button id="first"></button><span style="flex:1"></span><button id="last"></button></header></main>
        <nav data-vxs-sidebar data-mode="expanded"><div data-vxs-part="sidebar-chrome"><button id="side"></button></div></nav>
        <div data-vxs-part="sidebar-resize"></div>
        <aside data-vxs-help>Help</aside>
        <section class="vxs-runs"><header><span style="flex:1"></span><button id="runs"></button></header></section>
        <div class="vxs-rv-frame">Review</div>
        <div data-vxs-screen="engine-stopped">Stopped</div>
      </div>
      <div data-component="dialog-overlay"></div></html>`)
    const box = async (selector: string) => (await page.locator(selector).boundingBox())!
    for (const part of [
      "[data-vxs-header]",
      "[data-vxs-sidebar]",
      '[data-vxs-part="sidebar-resize"]',
      "[data-vxs-help]",
      ".vxs-runs",
      ".vxs-rv-frame",
      '[data-vxs-screen="engine-stopped"]',
      '[data-component="dialog-overlay"]',
    ])
      expect([part, (await box(part)).y]).toEqual([part, 0])
    const side = await box("#side")
    expect(side.x).toBeCloseTo(Math.max(12, layout.left), 1)
    // In one line with the window's own buttons: the middle of the 44 px row.
    expect(side.y + side.height / 2).toBe(22)
    for (const button of ["#last", "#runs"]) {
      const at = await box(button)
      expect(at.x + at.width).toBeLessThanOrEqual(1600 - layout.right)
    }
    // Every row that holds them moves the window; its buttons take their clicks.
    for (const row of ['[data-vxs-part="sidebar-chrome"]', "[data-vxs-header]"])
      await expect(page.locator(row)).toHaveCSS("app-region", "drag")
    for (const button of ["#side", "#last"]) await expect(page.locator(button)).toHaveCSS("app-region", "no-drag")
  })
}

test("in a browser the new design starts at the window's top", async ({ page }) => {
  await page.setContent(`
    <html data-shell="signature"><style>${signature}${stylesheet}</style>
    <nav data-vxs-sidebar data-mode="expanded"></nav><div data-vxs-part="hidden-chrome"><button>Show sidebar</button></div>
    </html>`)
  expect((await page.locator("[data-vxs-sidebar]").boundingBox())!.y).toBe(0)
  expect(await page.locator('[data-vxs-part="hidden-chrome"]').boundingBox()).toMatchObject({ x: 12, y: 8 })
})
