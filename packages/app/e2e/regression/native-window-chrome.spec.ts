import { expect, test } from "@playwright/test"
import { readFile } from "node:fs/promises"
import { nativeWindowChromeLayout } from "../../src/components/native-window-chrome-layout"

const stylesheet = await readFile(new URL("../../src/components/native-window-chrome.css", import.meta.url), "utf8")
const read = (path: string) => readFile(new URL(`../../src/signature/${path}`, import.meta.url), "utf8")
const sheets = (
  await Promise.all(["screens/workflows/runs/runs.css", "screens/workflows/review/review.css"].map(read))
).join("\n")
const signature = (
  await Promise.all(["frame/frame.css", "frame/session-tabs.css", "screens/session-tools/editor.css"].map(read))
).join("\n")

for (const os of ["macos", "windows"] as const) {
  test(`${os} native chrome protects every fullscreen surface without session tabs`, async ({ page }) => {
    const layout = nativeWindowChromeLayout({ enabled: true, platform: "desktop", os })!
    await page.setContent(`
      <html data-vector-native-chrome="${os}" style="--vector-native-chrome-height:${layout.height}px">
      <style>*{box-sizing:border-box}html,body{margin:0;height:100%}
        [data-vector-shell]{height:100%;display:flex;flex-direction:column}
        [data-vector-navigation]{position:fixed;inset:0 auto 0 0;width:280px;padding-top:48px}
        [data-vector-codespace],[data-component=dialog-v2],[data-vector-agent-launcher-overlay],[data-vector-pull-requests]{position:fixed;inset:0}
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

// The Signature strip is 0 tall, so the first row of the stage starts under the window's own buttons (138 x 40 px).
for (const [zoom, tabs] of [
  [1, false],
  [1, true],
  [2, false],
] as const) {
  test(`Windows buttons cover nothing of the first row: zoom ${zoom}, tabs ${tabs}`, async ({ page }) => {
    const layout = nativeWindowChromeLayout({
      enabled: true,
      platform: "desktop",
      os: "windows",
      zoom,
      variant: "signature",
    })!
    const tab =
      '<div data-part="tab"><button data-part="open">A session</button><button data-part="close">×</button></div>'
    await page.setContent(`
      <html data-shell="signature" data-vector-native-chrome="windows" style="--vector-native-chrome-right:${layout.right}px">
      <style>body{margin:0}${signature}</style>
      <main data-vxs-stage ${tabs ? "data-vxs-tabbed" : ""}>
        ${tabs ? `<div><nav data-vxs-session-tabs>${tab.repeat(30)}</nav></div>` : ""}
        <header data-vxs-header><span style="flex:1"></span><button>Panels</button></header>
        <header data-vxs-header data-kind="editor"><span style="flex:1"></span><button>Back to chat</button></header>
      </main></html>`)
    const free = page.viewportSize()!.width - layout.right
    const right = async (selector: string) => {
      const box = (await page.locator(selector).last().boundingBox())!
      return box.x + box.width
    }
    if (tabs) {
      const strip = page.locator("[data-vxs-session-tabs]")
      expect((await strip.boundingBox())!.x + (await strip.boundingBox())!.width).toBeLessThanOrEqual(free)
      await strip.evaluate((element) => element.scrollTo({ left: element.scrollWidth }))
      expect(await right('[data-part="close"]')).toBeLessThanOrEqual(free)
      // The strip takes the buttons' line, so the header under it keeps its own padding.
      await expect(page.locator("[data-vxs-header]").first()).toHaveCSS("padding-right", "12px")
      return
    }
    expect(await right("[data-vxs-header]:not([data-kind]) button")).toBeLessThanOrEqual(free)
    expect(await right('[data-kind="editor"] button')).toBeLessThanOrEqual(free)
  })
}

test("Signature's first row keeps its padding where the window draws no buttons", async ({ page }) => {
  await page.setContent(`
    <html data-shell="signature"><style>${signature}</style>
    <main data-vxs-stage><div><nav data-vxs-session-tabs></nav></div><header data-vxs-header></header></main></html>`)
  await expect(page.locator("[data-vxs-header]")).toHaveCSS("padding-right", "12px")
  await expect(page.locator("[data-vxs-session-tabs]")).toHaveCSS("padding-right", "8px")
})

for (const [name, html] of [
  ["repository trust banner", '<div data-component="prompt-trust-banner" style="padding:8px 16px">ROW</div>'],
  ["coordinated runs", '<section class="vxs-runs"><header>ROW</header></section>'],
  [
    "review sheet",
    '<section data-vxs-review="sheet" style="position:fixed;top:0;right:0"><div class="vxs-rv-head">ROW</div></section>',
  ],
  [
    "agent dashboard",
    '<div style="position:fixed;inset:0"><header data-vector-agent-dashboard-header style="display:flex">ROW</header></div>',
  ],
] as const) {
  test(`Windows buttons cover nothing of what opens at the top: ${name}`, async ({ page }) => {
    const row = '<div style="display:flex;flex:1"><span style="flex:1"></span><button>Close</button></div>'
    await page.setContent(`
      <html data-shell="signature" data-vector-native-chrome="windows" style="--vector-native-chrome-right:138px">
      <style>body{margin:0}${sheets}${stylesheet}</style>${html.replace("ROW", row)}</html>`)
    const box = (await page.getByRole("button", { name: "Close" }).boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width - 138)
  })
}
