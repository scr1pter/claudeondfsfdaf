// The image preview (U56.14): from the message box and from the conversation, by mouse and by keyboard.
import { expect, test, type Page } from "@playwright/test"
import { installScenario, WARN_ID, type Scenario } from "../tools/signature-scenarios/base"
import composer from "../tools/signature-scenarios/composer"
import { seedSignature } from "./flag"

/** A plain picture, wide enough to show the preview's own size. */
const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="500"><rect width="900" height="500" fill="#3b6b9a"/></svg>`
const url = `data:image/svg+xml;base64,${Buffer.from(PICTURE).toString("base64")}`

/** The sample, with a picture on the user's first message. */
function withPicture(setup: Scenario): Scenario {
  const messages = setup.mock.pageMessages
  type Item = { info: { id: string }; parts: object[] }
  return {
    ...setup,
    mock: {
      ...setup.mock,
      pageMessages: (id, limit, before) => {
        const page = messages(id, limit, before) as { items: Item[] }
        if (id !== WARN_ID) return page
        const file = (messageID: string) => ({
          id: "prt_picture",
          sessionID: WARN_ID,
          messageID,
          type: "file",
          mime: "image/svg+xml",
          filename: "panel.svg",
          url,
        })
        return {
          ...page,
          items: page.items.map((item, index) =>
            index === 0 ? { ...item, parts: [...item.parts, file(item.info.id)] } : item,
          ),
        }
      },
    },
  }
}

async function open(page: Page, on = true, uiScale = 1) {
  await page.setViewportSize({ width: 1520, height: 900 })
  const setup = withPicture(composer())
  await installScenario(page, setup, test.info().project.use.baseURL!)
  await seedSignature(page, { on, storage: setup.storage, settings: { accessibility: { uiScale } } })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const preview = (page: Page) => page.getByRole("dialog", { name: "panel.svg" })

test("a picture in the conversation opens by keyboard, closes, and gives the focus back", async ({ page }) => {
  await open(page)
  const picture = page.locator("[data-vxs-transcript]").getByRole("button", { name: "panel.svg" })
  await picture.focus()
  await page.keyboard.press("Enter")
  await expect(preview(page).getByRole("img", { name: "panel.svg" })).toBeVisible()
  await expect(preview(page).getByRole("button", { name: "Close" })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(preview(page)).toHaveCount(0)
  await expect(picture).toBeFocused()
  await page.keyboard.press("Space")
  await expect(preview(page)).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(preview(page)).toHaveCount(0)
  await expect(picture).toBeFocused()
})

test("the preview stands on the scrim in the dialog's panel, and a click beside it closes it", async ({ page }) => {
  await open(page)
  await page.locator("[data-vxs-transcript]").getByRole("button", { name: "panel.svg" }).click()
  await expect(preview(page)).toBeVisible()
  const [panel, dialogBackground, scrim] = await Promise.all([
    preview(page).evaluate((el) => {
      const style = getComputedStyle(el)
      return { radius: style.borderRadius, background: style.backgroundColor, width: (el as HTMLElement).offsetWidth }
    }),
    page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement("i"))
      probe.style.background = "var(--vxs-main)"
      const color = getComputedStyle(probe).backgroundColor
      probe.remove()
      return color
    }),
    page.locator('[data-component="dialog-overlay"]').evaluate((el) => getComputedStyle(el).backgroundColor),
  ])
  expect(panel).toEqual({ radius: "12px", background: dialogBackground, width: 1200 })
  expect(scrim).toBe("rgba(0, 0, 0, 0.32)")
  await page.mouse.click(20, 450)
  await expect(preview(page)).toHaveCount(0)
})

test("a picture in the message box opens it too", async ({ page }) => {
  await open(page)
  const box = page.locator('[data-vxs-composer="box"]')
  await box.locator('input[type="file"]').setInputFiles({
    name: "panel.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
      "base64",
    ),
  })
  const tile = box.getByRole("button", { name: "Open panel.png" })
  await tile.focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("dialog", { name: "panel.png" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(tile).toBeFocused()
})

test("flag off: today's preview", async ({ page }) => {
  await open(page, false)
  await page.locator('[data-slot="user-message-attachment"][data-type="image"]').click()
  const dialog = page.getByRole("dialog")
  await expect(dialog.locator('[data-slot="image-preview-close"]')).toBeVisible()
  await expect(dialog.locator('[data-component="vxs-icon-button"]')).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
})

test("with the UI at 135 % the preview and its Close button stay inside a small window", async ({ page }) => {
  await open(page, true, 1.35)
  await page.setViewportSize({ width: 1200, height: 640 })
  await page.locator("[data-vxs-transcript]").getByRole("button", { name: "panel.svg" }).press("Enter")
  // Playwright's boxes are the window's own pixels.
  for (const part of [preview(page), preview(page).getByRole("button", { name: "Close" })]) {
    const box = (await part.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(1200)
    expect(box.y + box.height).toBeLessThanOrEqual(640)
  }
})
