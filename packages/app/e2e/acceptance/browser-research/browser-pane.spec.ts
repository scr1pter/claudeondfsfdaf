import type { Page } from "@playwright/test"
import {
  expect,
  newSession,
  openProject,
  restartEngine,
  sendPrompt,
  test,
  waitForReply,
  type ModelServer,
} from "../helpers"
import { installPreload, openPreview, PREVIEW_PROBE_ERRORS, serve, startDesktop, type Desktop } from "./support"

// The browser beside the chat in the new design, as a person uses it, on pages that do not go as planned: a download, a
// page that wants the camera, one that crashes, a site that stops answering. The desktop's side is its real one in
// Electron (support.ts, startDesktop), given pointer input as the user's own.

const PORT = 45_971
const SITE = `http://localhost:${PORT}`
const PAGE = `<!doctype html><title>Shop</title><body style="background:#fff"><h1>Shop</h1>
<p><a id="next" href="/next">Next</a> <a id="file" href="/file" download>Download</a>
<button id="camera" onclick="navigator.mediaDevices.getUserMedia({ video: true }).catch((error) => (document.title = error.name))">Camera</button></p>`

test.use({
  allowedErrors: { ...PREVIEW_PROBE_ERRORS, "a site that stopped answering": /ERR_/ },
  design: "new",
})

const state: { desktop?: Desktop; site?: Awaited<ReturnType<typeof serve>> } = {}
const open = async () => (state.site = await serve(PORT, "127.0.0.1", () => PAGE))

test.beforeAll(async () => {
  state.desktop = await startDesktop()
  await restartEngine({
    env: {
      VECTOR_BROWSER_BRIDGE_URL: state.desktop.bridge.url,
      VECTOR_BROWSER_BRIDGE_TOKEN: state.desktop.bridge.token,
    },
  })
})

test.afterAll(async () => {
  await restartEngine()
  await state.desktop?.stop()
})

test.beforeEach(async () => void (await open()))
test.afterEach(async () => void (await state.site?.close()))

const desktop = () => state.desktop!
const browser = (page: Page) => page.locator("[data-vxs-browser]")
const button = (page: Page, name: string) => browser(page).getByRole("button", { name, exact: true })
const address = (page: Page) => page.getByRole("textbox", { name: "Browser address" })
const toast = (page: Page) => page.locator('[data-vxs="toast"]')

async function go(page: Page, url: string) {
  await address(page).fill(url)
  await address(page).press("Enter")
}

/** The person's own click on an element of the page. */
async function click(id: string) {
  const [x, y] = await desktop().page<number[]>(
    `(() => { const box = document.querySelector("#${id}").getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height / 2].map(Math.round) })()`,
  )
  await desktop().input([
    { type: "mouseMove", x, y },
    { type: "mouseDown", x, y, button: "left", clickCount: 1 },
    { type: "mouseUp", x, y, button: "left", clickCount: 1 },
  ])
}

/** A toast shows once the one before it has been read, so each is closed. */
async function closeToast(page: Page) {
  await toast(page).getByRole("button").first().click()
  await expect(toast(page)).toHaveCount(0)
}

async function openShop(page: Page, model: ModelServer) {
  const preload = await installPreload(page, desktop())
  await model.text("Ready.")
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Get ready")
  await waitForReply(page, "Ready.")
  await preload.enable()
  await openPreview(page)
  await closeToast(page)
  await go(page, `${SITE}/`)
  await expect(browser(page).getByRole("tab", { name: /^Shop/ })).toBeVisible()
  await expect.poll(async () => (await desktop().view()).bounds?.width ?? 0).toBeGreaterThan(300)
}

test("a site that stops answering is told in a plain sentence, however its page was asked for", async ({
  page,
  model,
}) => {
  await openShop(page, model)
  await state.site!.close()
  await button(page, "Reload page").click()
  await expect(toast(page)).toContainText("Couldn’t open the page")
  await expect(toast(page)).toContainText(`localhost:${PORT} isn’t answering.`)
  await expect(toast(page)).not.toContainText("ERR_")
  // The tab names the site once.
  await expect(browser(page).getByRole("tab")).toHaveText(`localhost:${PORT}`)

  await closeToast(page)
  await go(page, `${SITE}/next`)
  await expect(toast(page)).toHaveCount(1)
  await expect(toast(page)).toContainText(`localhost:${PORT} isn’t answering.`)
  await expect(toast(page)).not.toContainText("ERR_")

  await open()
  await button(page, "Reload page").click()
  await expect(browser(page).getByRole("tab", { name: /^Shop/ })).toBeVisible()
})

test("a download and a page that wants the camera are told to be off", async ({ page, model }) => {
  await openShop(page, model)
  await click("camera")
  await expect(toast(page)).toContainText("Camera, microphone and location are off in Vector’s browser.")
  await expect(browser(page).getByRole("tab", { name: /^NotAllowedError/ })).toBeVisible()
  await closeToast(page)
  await click("file")
  await expect(toast(page)).toContainText("Downloads are off in Vector’s browser.")
  await expect(toast(page)).toHaveCount(1)
})

test("going back to the first page leaves the keyboard on the buttons", async ({ page, model }) => {
  await openShop(page, model)
  await click("next")
  await expect(address(page)).toHaveValue(`${SITE}/next`)
  await button(page, "Go back").focus()
  await page.keyboard.press("Enter")
  await expect(address(page)).toHaveValue(`${SITE}/`)
  await expect(button(page, "Go back")).toBeDisabled()
  await expect(button(page, "Go forward")).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(address(page)).toHaveValue(`${SITE}/next`)
  await expect(button(page, "Go forward")).toBeDisabled()
  await expect(button(page, "Go back")).toBeFocused()
})

test("in a pane of 320 px the tab in front fits its row, with its close button", async ({ page, model }) => {
  await openShop(page, model)
  await button(page, "New tab").last().click()
  await go(page, `${SITE}/next`)
  await expect(browser(page).getByRole("tab")).toHaveCount(2)
  const box = (await browser(page).boundingBox())!
  await page.mouse.move(box.x - 1, box.y + 300)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width - 320, box.y + 300, { steps: 8 })
  await page.mouse.up()
  await expect.poll(async () => Math.round((await browser(page).boundingBox())!.width)).toBeLessThanOrEqual(321)
  const fits = () =>
    browser(page)
      .getByRole("tablist")
      .evaluate((list) => {
        const close = list.querySelector('[data-selected] [data-slot="close"]')!.getBoundingClientRect()
        const row = list.getBoundingClientRect()
        return close.left >= row.left && close.right <= row.right
      })
  await expect.poll(fits).toBe(true)
  // Told apart by their ports: the address has room for this computer's name and the port's start.
  const host = browser(page).locator('[data-vxs-part="browser-address"] [data-slot="shown"]')
  expect((await host.boundingBox())!.width).toBeGreaterThan(75)
  // The other tab, picked, comes whole into the row as well.
  await browser(page).getByRole("tab").first().focus()
  await page.keyboard.press("Enter")
  await expect(address(page)).toHaveValue(`${SITE}/`)
  await expect.poll(fits).toBe(true)
})
